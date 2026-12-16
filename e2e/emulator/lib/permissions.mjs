// Runtime permissions on the emulator: their state in `dumpsys package`, a
// reset that makes the system ask again, and the answer to the system's
// permission dialog, found in the accessibility tree.
import fs from 'node:fs'
import path from 'node:path'
import { sleep } from '../../lib/env.mjs'
import { tapAndRead } from './probe.mjs'

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The state of `permission` for the app in `dumpsys package`: `granted`
 * (true or false) and its flags, or undefined when the app does not request
 * it (a split permission the system adds is listed like a declared one).
 */
export function permissionState(device, applicationId, permission) {
  const dump = device.shell(`dumpsys package ${applicationId}`)
  const line = new RegExp(
    `^\\s*${escape(permission)}: granted=(true|false)(?:, flags=\\[\\s*([^\\]]*)\\])?`,
    'm',
  ).exec(dump)
  if (!line) return undefined
  return { granted: line[1] === 'true', flags: (line[2] ?? '').trim() }
}

/** The state as evidence: `granted`, `denied` with the flags, or `not requested`. */
export const describeState = state =>
  state === undefined
    ? 'not requested'
    : `${state.granted ? 'granted' : 'denied'}${state.flags ? ` [${state.flags}]` : ''}`

/** The target API level of the installed app (`targetSdk=` in `dumpsys package`). */
export function targetSdkOf(device, applicationId) {
  const match = /\btargetSdk=(\d+)/.exec(device.shell(`dumpsys package ${applicationId}`))
  if (!match) throw new Error(`no targetSdk for ${applicationId} in dumpsys package`)
  return Number(match[1])
}

/**
 * Revokes the permission and clears its user-set and user-fixed flags, so the
 * next request shows the system's dialog again; a refusal sets them
 * (developer.android.com/training/permissions/requesting#handle-denial).
 * Revoking a granted runtime permission ends the app's process.
 */
export function resetPermission(device, applicationId, permission) {
  device.shell(`pm revoke ${applicationId} ${permission}`, { allowFail: true })
  device.shell(`pm clear-permission-flags ${applicationId} ${permission} user-set user-fixed`, {
    allowFail: true,
  })
}

/**
 * The labels of the dialog's buttons. The grant screens of the permission
 * controller (Wear OS 5.1) and of Health Connect's controller (a health
 * permission from Wear OS 6) are Compose screens whose buttons have no
 * resource id in the accessibility tree, so a button is the node of the
 * dialog with its label.
 */
const LABELS = {
  allow: /^(allow|while using (the )?app)$/i,
  deny: /^(don[’']t allow|deny)$/i,
}

/**
 * Nodes of the system's permission dialog: the permission controller's
 * package, or, for a health permission from API 36, Health Connect's
 * controller, to which the permission controller hands the request
 * (`WearGrantPermissionsActivity` in logcat).
 */
const isDialog = node => /permissioncontroller|healthconnect\.controller/i.test(node.pkg)

const dialogText = nodes =>
  nodes
    .map(n => n.text)
    .filter(Boolean)
    .join(' | ')

const describeNodes = nodes =>
  nodes
    .map(n => [n.id, n.text || n.desc, n.className.split('.').pop()].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(' / ')

function findButton(nodes, choice) {
  const node = nodes.find(n => LABELS[choice].test((n.text || n.desc).trim()))
  return node ? { node, by: `"${node.text || node.desc}"` } : undefined
}

/**
 * Answers the system's permission dialog with `choice` (`allow` or `deny`),
 * each dialog that follows as well (up to four), and returns once a dialog
 * was answered and none shows any more: for each, its text and the button
 * taken. The dump of each dialog is saved in the run's scratch folder as
 * `<name>-<n>.xml`. Throws when no dialog shows within `timeout`, or when a
 * dialog has no button for the choice, with the nodes it has.
 */
export async function answerPermissionDialogs(context, choice, { name, timeout = 20_000 }) {
  const { device } = context
  const answered = []
  let gone = 0
  const deadline = Date.now() + timeout
  let xml = ''
  let nodes = []
  while (Date.now() < deadline || answered.length > 0) {
    nodes = await device.nodes({ onXml: text => (xml = text) })
    const dialog = nodes.filter(isDialog)
    if (dialog.length === 0) {
      // The dialog of the next permission can take a moment to show.
      if (answered.length > 0 && ++gone >= 3) return answered
      if (answered.length === 0 && Date.now() >= deadline) break
      await sleep(700)
      continue
    }
    gone = 0
    if (answered.length >= 4) throw new Error(`a fifth permission dialog: ${describeNodes(dialog)}`)
    fs.writeFileSync(path.join(context.scratch, `${name}-${answered.length + 1}.xml`), xml)
    let button = findButton(dialog, choice)
    // A round screen can leave the buttons below the edge; the dialog scrolls.
    for (let swipe = 0; swipe < 4 && (!button || offScreen(device, button.node)); swipe++) {
      device.swipeUp()
      await sleep(600)
      button = findButton((await device.nodes()).filter(isDialog), choice)
    }
    if (!button || offScreen(device, button.node)) {
      throw new Error(`no ${choice} button in the permission dialog: ${describeNodes(dialog)}`)
    }
    const [x1, y1, x2, y2] = button.node.bounds
    device.shell(`input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`)
    const text = dialogText(dialog)
    answered.push({ text, by: button.by, pkg: button.node.pkg })
    // The next read waits until this dialog is gone or another one shows, so a
    // dialog still closing is not answered twice: a second tap would reach the
    // app under it.
    const until = Date.now() + 8000
    for (;;) {
      await sleep(500)
      const next = (await device.nodes()).filter(isDialog)
      if (next.length === 0 || dialogText(next) !== text) break
      if (Date.now() > until) throw new Error(`the permission dialog stayed after ${button.by}`)
    }
  }
  fs.writeFileSync(path.join(context.scratch, `${name}-none.xml`), xml)
  const packages = [...new Set(nodes.map(n => n.pkg))].join(', ')
  throw new Error(
    `no permission dialog within ${timeout / 1000} s; packages on screen: ${packages}; nodes: ${describeNodes(nodes).slice(0, 300)}`,
  )
}

const offScreen = (device, node) =>
  node.bounds[3] - node.bounds[1] <= 4 || node.bounds[1] >= device.height() - 8

/** The outcome of the `Perms` chip (checkPermissions) and of the `Ask` chip (requestPermissions). */
const PERMS = /hr (granted|denied|prompt)\b|[A-Z_]{4,}/
const ASKED = /asked (\w+)|[A-Z_]{4,}/

/** A permission's name without the `android.permission.` prefix. */
export const shortName = permission => permission.replace(/^android\.permission\./, '')

/**
 * One heart-rate request through the system's dialog, on a screen with the
 * chips `Perms` (`hr <state>`) and `Ask` (`asked <state>`): `permissions` are
 * reset so the system asks again, `open` brings the screen to the front (the
 * reset may have ended the process), and the dialog is answered with
 * `choice`. Returns what checkPermissions read before and after, what
 * requestPermissions resolved, the dialogs, and the state of each
 * permission in `dumpsys package` afterwards.
 */
export async function promptRound(context, { choice, open, applicationId, permissions, name }) {
  const { device } = context
  for (const permission of permissions) resetPermission(device, applicationId, permission)
  await sleep(1000)
  await open()
  const before = await tapAndRead(device, 'Perms', PERMS, 'checkPermissions before the request')
  const scrolled = await device.tapText('Ask')
  const dialogs = await answerPermissionDialogs(context, choice, { name })
  if (scrolled) await device.scrollToTop()
  const asked = await device.waitForText(ASKED, 'the answer of requestPermissions', 20_000)
  const after = await tapAndRead(device, 'Perms', PERMS, 'checkPermissions after the request')
  const states = Object.fromEntries(
    permissions.map(permission => [permission, permissionState(device, applicationId, permission)]),
  )
  return {
    choice,
    before: before[1] ?? before[0],
    dialogs,
    asked: asked[1] ?? asked[0],
    after: after[1] ?? after[0],
    states,
  }
}

/** A round as evidence. */
export const describeRound = round =>
  [
    `${round.choice}: ${round.dialogs.map(d => `"${d.text.slice(0, 90)}" (${d.by} in ${d.pkg})`).join(', ')}`,
    `checkPermissions ${round.before} -> asked ${round.asked} -> ${round.after}`,
    ...Object.entries(round.states).map(([p, state]) => `${shortName(p)} ${describeState(state)}`),
  ].join(', ')
