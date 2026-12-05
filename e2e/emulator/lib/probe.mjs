// Driving the probe app (e2e/emulator/probe-app) and reading what it shows.
import { sleep } from '../../lib/env.mjs'

export const ACTIVITY = 'wearjs.shell.MainActivity'

/** Projects made once and shared by the steps that follow. */
export const projects = {}

export function launch(device, applicationId) {
  device.shell(`am start -n ${applicationId}/${ACTIVITY}`)
}

/** Bring the probe app to the front, on its list of probes. */
export async function probeHome({ device }) {
  for (let i = 0; i < 4; i++) {
    const text = await device.screenText()
    // The rows read "probe <name>"; no probe screen shows that text.
    if (text.includes('probe ')) return
    if (!device.pid(projects.probe.applicationId) || !/Probe|probe|\w/.test(text)) break
    device.key('KEYCODE_BACK')
    await sleep(700)
  }
  launch(device, projects.probe.applicationId)
  await device.waitForText(/probe \w+/, 'the probe list')
}

/** Open one probe screen from the list. */
export async function openProbe(context, name) {
  await probeHome(context)
  // The list is longer than the default number of swipes reaches from its top.
  await context.device.tapText(`probe ${name}`, { scroll: 12 })
  await context.device.waitForText(new RegExp(`(^| \\| )${name}( \\| |$)`), `the ${name} screen`)
}

/** A number read from the screen with `pattern` (one capture group). */
export async function readNumber(device, pattern) {
  const text = await device.screenText()
  const match = pattern.exec(text)
  if (!match) throw new Error(`${pattern} not on screen: ${text.slice(0, 300)}`)
  return Number(match[1])
}

/** Errors the shell or the runtime logged since `since`. */
export function shellErrors(device, since) {
  return device
    .logcat(since, 'wear:E AndroidRuntime:E *:S')
    .split('\n')
    .filter(line => /^[EF]\//.test(line))
}

/** Tap a chip and wait for the probe's outcome line to match `pattern`. */
export async function tapAndRead(device, label, pattern, description, timeout = 20_000) {
  await device.tapText(label)
  return device.waitForText(pattern, description ?? `the outcome of ${label}`, timeout)
}

/**
 * As `tapAndRead`, with the outcome read at the top of the screen. The
 * outcome line is the first line of a probe screen; when a long outcome has
 * pushed the chip below the edge, reaching the chip scrolls the list, and the
 * line is then above the screen and out of the dump.
 */
export async function tapAndReadAtTop(device, label, pattern, description, timeout = 20_000) {
  await device.tapText(label)
  await device.scrollToTop()
  return device.waitForText(pattern, description ?? `the outcome of ${label}`, timeout)
}

/** A shell command run as the app (`run-as`, debug builds only). */
export function runAs(device, applicationId, command) {
  return device.shell(`run-as ${applicationId} ${command}`, { allowFail: true })
}
