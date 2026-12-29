// Driving the probe app (e2e/emulator/probe-app) and reading what it shows.
import { sleep } from '../../lib/env.mjs'

export const ACTIVITY = 'wearjs.shell.MainActivity'
export const HEALTH_SERVICES = 'com.google.android.wearable.healthservices'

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
  await context.device.tapText(`probe ${name}`, { scroll: 12, row: /^probe / })
  await context.device.waitForText(new RegExp(`(^| \\| )${name}( \\| |$)`), `the ${name} screen`)
}

/**
 * End an app's process while it is in the background, the way the system does.
 * Health Services of the Wear OS 3 image stays bound to an app that used it,
 * and the system keeps such a process. The service is ended first there, and
 * the request is repeated until the system has noticed.
 */
export async function endInBackground({ device, waitFor }, applicationId) {
  const pid = device.pid(applicationId)
  const bound = device.apiLevel() < 33
  if (bound) device.shell(`am force-stop ${HEALTH_SERVICES}`)
  device.shell(`am kill ${applicationId}`)
  await waitFor(
    () => {
      if (device.pid(applicationId) !== pid) return true
      if (bound) device.shell(`am kill ${applicationId}`)
      return false
    },
    'the process to end',
    { timeout: 10_000 },
  )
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

/**
 * Tap a chip and wait for the probe's outcome line to match `pattern`. The
 * outcome line is the first line of a probe screen, and a lazy list leaves the
 * lines above the screen out of the dump. When reaching the chip scrolled the
 * list, it is brought back to its top before the line is read.
 */
export async function tapAndRead(device, label, pattern, description, timeout = 20_000) {
  if (await device.tapText(label)) await device.scrollToTop()
  return device.waitForText(pattern, description ?? `the outcome of ${label}`, timeout)
}

/** A shell command run as the app (`run-as`, debug builds only). */
export function runAs(device, applicationId, command) {
  return device.shell(`run-as ${applicationId} ${command}`, { allowFail: true })
}
