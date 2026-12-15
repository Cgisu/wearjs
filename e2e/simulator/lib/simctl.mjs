// simctl for one watchOS simulator: the device is named in every command, and
// a device that is not a watch simulator is refused.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { sleep, waitFor } from '../../lib/env.mjs'

/** The simulator the check runs on unless `--udid` names another. */
export const DEFAULT_UDID = '94D40101-E854-40EA-98BE-36D1F713E70A'

function run(args, { allowFail = false, timeout = 120_000, env, input } = {}) {
  const result = spawnSync('xcrun', ['simctl', ...args], {
    encoding: 'utf8',
    timeout,
    input,
    env: env ? { ...process.env, ...env } : process.env,
    maxBuffer: 64 << 20,
  })
  if (result.error) throw new Error(`simctl ${args.join(' ')}: ${result.error.message}`)
  if (result.status !== 0 && !allowFail) {
    throw new Error(
      `simctl ${args.join(' ')} exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
    )
  }
  return result.stdout
}

/** The watch simulators `simctl` lists, as `{ udid, name, state, runtime }`. */
function listWatches() {
  const parsed = JSON.parse(run(['list', 'devices', 'available', '--json']))
  return Object.entries(parsed.devices)
    .filter(([runtime]) => runtime.includes('watchOS'))
    .flatMap(([runtime, devices]) =>
      devices.map(device => ({ ...device, runtime: runtime.split('.').pop() })),
    )
}

/**
 * The simulator to run on: `wanted`, or the default, which must be an
 * available watch simulator. `wear run` and `wear dev` pick a booted watch
 * first, so no other watch simulator should be booted.
 */
export function pickSimulator(wanted = DEFAULT_UDID) {
  const watches = listWatches()
  const chosen = watches.find(device => device.udid === wanted)
  if (!chosen) {
    throw new Error(
      `"${wanted}" is not an available watchOS simulator ("xcrun simctl list devices available" lists ${
        watches.map(device => device.udid).join(', ') || 'none'
      }).`,
    )
  }
  const others = watches.filter(device => device.udid !== wanted && device.state === 'Booted')
  if (others.length > 0) {
    throw new Error(
      `Another watch simulator is booted (${others.map(device => device.name).join(', ')}). The CLI uses a booted watch when one exists, so shut it down.`,
    )
  }
  return chosen
}

/** One watch simulator, addressed by udid in every command. */
export class Simulator {
  constructor(device) {
    this.udid = device.udid
    this.name = device.name
    this.runtime = device.runtime
    this.attached = new Set()
  }

  simctl(args, options) {
    return run(args, options)
  }

  get booted() {
    return listWatches().some(device => device.udid === this.udid && device.state === 'Booted')
  }

  /** Boot when shut down and wait until the system is up; returns whether this call booted it. */
  boot() {
    const wasBooted = this.booted
    if (!wasBooted) run(['boot', this.udid])
    run(['bootstatus', this.udid, '-b'], { timeout: 600_000 })
    return !wasBooted
  }

  shutdown() {
    run(['shutdown', this.udid], { allowFail: true })
  }

  install(appPath) {
    run(['install', this.udid, appPath], { timeout: 300_000 })
  }

  /**
   * Start an installed app. A running copy is ended first. With `log`, a file
   * that receives what the app prints (`print` and the script's console in a
   * debug build): `simctl launch --console-pty` stays attached to the app and
   * relays its output to the file. The attached `simctl` ends with the app. `env` reaches
   * the app as it is named.
   */
  launch(bundleId, { log, env = {} } = {}) {
    const childEnv = Object.fromEntries(
      Object.entries(env).map(([name, value]) => [`SIMCTL_CHILD_${name}`, value]),
    )
    if (!log) {
      return run(['launch', '--terminate-running-process', this.udid, bundleId], { env: childEnv })
    }
    const out = fs.openSync(log, 'a')
    const child = spawn(
      'xcrun',
      ['simctl', 'launch', '--console-pty', '--terminate-running-process', this.udid, bundleId],
      { stdio: ['ignore', out, out], env: { ...process.env, ...childEnv } },
    )
    this.attached.add(child)
    child.once('exit', () => {
      fs.closeSync(out)
      this.attached.delete(child)
    })
    return ''
  }

  /** End the attached `simctl launch` processes this object started. */
  detach() {
    for (const child of this.attached) child.kill('SIGTERM')
  }

  terminate(bundleId) {
    run(['terminate', this.udid, bundleId], { allowFail: true })
  }

  /** Deliver a simulated remote notification: `payload` is the APNs JSON, at most 4096 bytes. */
  push(bundleId, payload) {
    run(['push', this.udid, bundleId, '-'], { input: JSON.stringify(payload) })
  }

  uninstall(bundleId) {
    run(['uninstall', this.udid, bundleId], { allowFail: true })
  }

  /** The process id of a running app, or an empty string. */
  pid(bundleId) {
    const listed = run(['spawn', this.udid, 'launchctl', 'list'], { allowFail: true })
    for (const line of listed.split('\n')) {
      const [pid, , label] = line.trim().split(/\s+/)
      if (label && label.includes(bundleId) && /^\d+$/.test(pid)) return pid
    }
    return ''
  }

  /** The app's data container on the Mac. */
  dataContainer(bundleId) {
    return run(['get_app_container', this.udid, bundleId, 'data'], { allowFail: true }).trim()
  }

  /** Wait until the app has a new process: none, or one other than `previous`. */
  async waitForNewProcess(bundleId, previous, description = 'a new process') {
    return waitFor(
      () => {
        const pid = this.pid(bundleId)
        return pid && pid !== previous ? pid : ''
      },
      description,
      { timeout: 30_000, interval: 500 },
    )
  }

  async waitForExit(bundleId, description = 'the process to end') {
    await waitFor(() => !this.pid(bundleId), description, { timeout: 15_000, interval: 500 })
    await sleep(300)
  }
}
