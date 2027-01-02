// simctl for one watchOS simulator: the device is named in every command, and
// a device that is not a watch simulator is refused.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, waitFor } from '../../lib/env.mjs'
import { selectSimulator, watchSimulators } from './select.mjs'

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

/** The watch simulators `simctl` lists, those of the newest watchOS first. */
const listWatches = () =>
  watchSimulators(JSON.parse(run(['list', 'devices', 'available', '--json'])))

/** The simulator to run on: the one `--udid` names, or one that is available (select.mjs). */
export const pickSimulator = wanted => selectSimulator(listWatches(), wanted)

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

  /** `action` (`grant`, `revoke` or `reset`) a permission of an app. */
  privacy(action, service, bundleId) {
    run(['privacy', this.udid, action, service, bundleId])
  }

  /** Move the simulated position along waypoints of `<latitude>,<longitude>`, with an update each second. */
  startRoute(waypoints) {
    run(['location', this.udid, 'start', '--speed=10', '--interval=1', ...waypoints])
  }

  /** End a simulated route and take the simulated position away. */
  clearLocation() {
    run(['location', this.udid, 'clear'], { allowFail: true })
  }

  /** The screen as the bytes of a PNG: the same bytes as long as the same is drawn. */
  screenshot() {
    const file = path.join(os.tmpdir(), `wear-screen-${process.pid}.png`)
    try {
      run(['io', this.udid, 'screenshot', file])
      return fs.readFileSync(file)
    } finally {
      fs.rmSync(file, { force: true })
    }
  }

  /**
   * Wait until the screen has stayed the same for `still` ms, and with `after`,
   * until it is another one than that picture. For the system's own views,
   * which are not in the accessibility tree: one that comes in is ready for a
   * tap when it has stopped moving. Returns the picture.
   */
  async waitForStill(description, { after, still = 3000, timeout = 40_000 } = {}) {
    let shown
    let since = 0
    return waitFor(
      () => {
        const now = this.screenshot()
        if (!shown?.equals(now)) {
          shown = now
          since = Date.now()
        }
        return !after?.equals(now) && Date.now() - since >= still ? now : false
      },
      description,
      { timeout, interval: 500 },
    )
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

  /** The container of an app group of the app on the Mac, or an empty string. */
  groupContainer(bundleId, group) {
    const listed = run(['get_app_container', this.udid, bundleId, 'groups'], { allowFail: true })
    const line = listed.split('\n').find(text => text.startsWith(`${group}\t`))
    return line ? line.slice(group.length + 1).trim() : ''
  }

  /** The installed app on the Mac. */
  appContainer(bundleId) {
    return run(['get_app_container', this.udid, bundleId, 'app'], { allowFail: true }).trim()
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
