// adb for one emulator: the serial is named in every command, the screen is
// read with `uiautomator dump`, and taps go to the centre of a node found by
// its text. Physical devices are refused.
import { spawn, spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { sleep, waitFor } from '../../lib/env.mjs'

/** The adb binary: `ADB`, the SDK named by `ANDROID_HOME`/`ANDROID_SDK_ROOT`, the macOS default SDK, or `adb` on PATH. */
export function findAdb() {
  if (process.env.ADB) return process.env.ADB
  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Android/sdk') : undefined)
  if (sdk) {
    const candidate = path.join(sdk, 'platform-tools', 'adb')
    const probe = spawnSync(candidate, ['version'], { encoding: 'utf8' })
    if (probe.status === 0) return candidate
  }
  return 'adb'
}

const ADB = findAdb()

function run(args, { allowFail = false, timeout = 60_000, input, encoding = 'utf8' } = {}) {
  const result = spawnSync(ADB, args, { encoding, timeout, input, maxBuffer: 64 << 20 })
  if (result.error) throw new Error(`adb ${args.join(' ')}: ${result.error.message}`)
  if (result.status !== 0 && !allowFail) {
    throw new Error(
      `adb ${args.join(' ')} exited ${result.status}: ${String(result.stderr || result.stdout)
        .trim()
        .slice(0, 300)}`,
    )
  }
  return result.stdout
}

/**
 * The serial of the only emulator attached; `wanted`, when given, must be it.
 * A device that is not an emulator is refused, by its serial and by the
 * `ro.kernel.qemu`/`ro.boot.qemu` properties, and so is one that is not a watch.
 */
export function pickEmulator(wanted) {
  const listed = run(['devices'])
    .split('\n')
    .slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial && state === 'device')
    .map(([serial]) => serial)
  // `wear run` and `wear dev` install on the first emulator attached and take
  // no serial, so the check needs exactly one emulator; `wanted` must be it.
  const emulators = listed.filter(s => s.startsWith('emulator-'))
  if (emulators.length === 0) {
    throw new Error('No emulator is attached ("adb devices" lists none). Start a Wear OS AVD.')
  }
  if (emulators.length > 1) {
    throw new Error(
      `More than one emulator is attached (${emulators.join(', ')}). The CLI installs on the first one and takes no serial, so leave one running.`,
    )
  }
  const serial = wanted ?? emulators[0]
  if (!listed.includes(serial)) {
    throw new Error(
      `"${serial}" is not attached ("adb devices" lists ${listed.join(', ') || 'none'}).`,
    )
  }
  const qemu = run(['-s', serial, 'shell', 'getprop ro.kernel.qemu; getprop ro.boot.qemu'])
  if (!serial.startsWith('emulator-') || !/1/.test(qemu)) {
    throw new Error(`"${serial}" is not an emulator; this check never runs on a physical device.`)
  }
  const characteristics = run(['-s', serial, 'shell', 'getprop', 'ro.build.characteristics'])
  if (!characteristics.includes('watch')) {
    throw new Error(
      `"${serial}" is not a Wear OS emulator (characteristics: ${characteristics.trim()}).`,
    )
  }
  return serial
}

/** One emulator, addressed by serial in every command. */
export class Device {
  constructor(serial) {
    this.serial = serial
  }

  adb(args, options) {
    return run(['-s', this.serial, ...args], options)
  }

  shell(command, options) {
    return this.adb(['shell', command], options)
  }

  /** `adb emu <command>`: the emulator console (geo fix, sensor set, kill). */
  emu(command) {
    return this.adb(['emu', ...command.split(' ')])
  }

  /** The API level of the system image (`ro.build.version.sdk`). */
  apiLevel() {
    this.sdk ??= Number(this.shell('getprop ro.build.version.sdk').trim())
    return this.sdk
  }

  pid(applicationId) {
    return this.shell(`pidof ${applicationId}`, { allowFail: true }).trim()
  }

  /** Lines of logcat since `since` (a `logcat -T` time), optionally for one tag. */
  logcat(since, filter = '*:V') {
    const args = ['logcat', '-d', '-v', 'brief']
    if (since) args.push('-T', since)
    return this.adb([...args, ...filter.split(' ')], { allowFail: true })
  }

  /** The device clock in the format `logcat -T` takes. */
  now() {
    return this.shell("date '+%m-%d %H:%M:%S.000'").trim()
  }

  /** Follow logcat in the background; `lines()` returns what arrived so far. */
  follow(filter = '*:V') {
    const child = spawn(
      ADB,
      ['-s', this.serial, 'logcat', '-v', 'brief', '-T', '1', ...filter.split(' ')],
      {
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
    let text = ''
    child.stdout.on('data', chunk => (text += chunk))
    return {
      lines: () => text,
      stop: () => child.kill('SIGTERM'),
    }
  }

  /** Keep the screen on and awake for the run; returns the undo. */
  stayAwake() {
    const timeout = this.shell('settings get system screen_off_timeout').trim()
    this.shell('svc power stayon true')
    this.shell('settings put system screen_off_timeout 1800000')
    this.wake()
    return () => {
      this.shell('svc power stayon false', { allowFail: true })
      if (/^\d+$/.test(timeout)) {
        this.shell(`settings put system screen_off_timeout ${timeout}`, { allowFail: true })
      }
    }
  }

  /**
   * Sets the font scale to 1.0, the scale the steps that read text from the
   * screen are written for: a larger one wraps a line and moves the nodes
   * below it. Returns the function that puts back the value it found, with
   * that value as its `found`.
   */
  defaultFontScale() {
    const found = this.shell('settings get system font_scale').trim()
    this.shell('settings put system font_scale 1.0')
    const restore = () => {
      if (/^\d+(\.\d+)?$/.test(found)) {
        this.shell(`settings put system font_scale ${found}`, { allowFail: true })
      } else {
        this.shell('settings delete system font_scale', { allowFail: true })
      }
    }
    restore.found = found
    return restore
  }

  /**
   * Turns the animations of the system on at their normal length, whatever the
   * image has; returns the function that puts back the value it found.
   */
  normalAnimations() {
    const setting = 'global animator_duration_scale'
    const found = this.shell(`settings get ${setting}`).trim()
    this.shell(`settings put ${setting} 1`)
    return () => {
      const known = /^\d+(\.\d+)?$/.test(found)
      this.shell(known ? `settings put ${setting} ${found}` : `settings delete ${setting}`, {
        allowFail: true,
      })
    }
  }

  wake() {
    this.shell('input keyevent KEYCODE_WAKEUP', { allowFail: true })
  }

  /**
   * How many pixels of the screen are lit, from `from` (a share of the height)
   * down: what is drawn, which the texts of a dump do not tell. `screencap`
   * without `-p` writes a header that starts with the width and the height, and
   * then four bytes for each pixel.
   */
  litPixels({ from = 0, above = 128 } = {}) {
    // A message of `screencap` would arrive among the pixels.
    const raw = this.adb(['exec-out', 'screencap 2>/dev/null'], { encoding: 'buffer' })
    const [width, height] = [raw.readUInt32LE(0), raw.readUInt32LE(4)]
    const header = raw.length - width * height * 4
    if (header < 12 || header > 64) {
      throw new Error(`screencap wrote ${raw.length} bytes for ${width} x ${height} pixels`)
    }
    let lit = 0
    for (let i = header + Math.round(height * from) * width * 4; i < raw.length; i += 4) {
      if (raw[i] + raw[i + 1] + raw[i + 2] > above * 3) lit++
    }
    return lit
  }

  /**
   * The nodes on screen: text, content description, resource id, package,
   * class, bounds, clickable. A dump can fail while the screen keeps
   * changing; it is retried, after waking the screen unless `wake` is false
   * (a read of the dimmed screen). `onXml` receives the dump as it was read.
   */
  async nodes({ onXml, wake = true } = {}) {
    let last
    const file = '/sdcard/wear-e2e-ui.xml'
    for (let attempt = 0; attempt < 6; attempt++) {
      let out = ''
      try {
        // The old file goes first, so a failed dump is never read as the current screen.
        out = this.shell(`rm -f ${file}; uiautomator dump ${file} >/dev/null 2>&1; cat ${file}`, {
          allowFail: true,
          timeout: 30_000,
        })
      } catch (error) {
        // A dump waits for the screen to settle and can time out; the next one may not.
        out = error instanceof Error ? error.message : String(error)
      }
      if (out.includes('<hierarchy')) {
        onXml?.(out)
        return parseNodes(out)
      }
      last = out.trim().slice(0, 200)
      if (wake) this.wake()
      await sleep(500)
    }
    throw new Error(`uiautomator dump failed: ${last}`)
  }

  /** The texts on screen, in document order, joined with " | "; `wake` as for `nodes`. */
  async screenText({ wake } = {}) {
    const nodes = await this.nodes({ wake })
    return nodes
      .map(n => n.text || n.desc)
      .filter(Boolean)
      .join(' | ')
  }

  /** Wait until the screen text matches `pattern`; returns the match. */
  waitForText(pattern, description, timeout = 15_000) {
    const regex = pattern instanceof RegExp ? pattern : new RegExp(escape(pattern))
    let seen = ''
    return waitFor(
      async () => {
        this.wake()
        seen = await this.screenText()
        return regex.exec(seen)
      },
      `${description ?? regex} on screen`,
      { timeout, interval: 400 },
    ).catch(error => {
      throw new Error(`${error.message.split('; last value')[0]}; screen: ${seen.slice(0, 300)}`)
    })
  }

  /**
   * Tap the node whose text is exactly `label`, scrolling down, then up, to find
   * it. Returns whether the list was scrolled to reach it.
   *
   * A swipe can arrive without its moves, for example while the emulator
   * stalls, and the finger down and the finger up that are left are a tap on
   * the row under the finger. `row` matches the rows of the
   * list that is searched; when none is on the screen after a swipe, the screen
   * the tap opened is left again, once and with a line in the output.
   */
  async tapText(label, { scroll = 5, row } = {}) {
    let wentBack = false
    for (let attempt = 0; attempt <= scroll * 2 + 1; attempt++) {
      const nodes = await this.nodes()
      if (row && attempt > 0 && !wentBack && !nodes.some(n => row.test(n.text))) {
        wentBack = true
        console.log(
          `# a swipe opened a row while looking for "${label}": ${nodes.map(n => n.text).find(Boolean)}; went back`,
        )
        this.key('KEYCODE_BACK')
        await sleep(900)
        continue
      }
      const node = nodes.find(n => n.text === label || n.desc === label)
      if (node && node.bounds[3] - node.bounds[1] > 4 && node.bounds[1] < this.height() - 8) {
        const [x1, y1, x2, y2] = node.bounds
        this.shell(`input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`)
        return attempt > 0
      }
      if (attempt < scroll) this.swipeUp()
      else this.swipeDown()
      await sleep(500)
    }
    throw new Error(`no "${label}" on screen: ${(await this.screenText()).slice(0, 300)}`)
  }

  screenSize() {
    if (!this.size) {
      const match = /(\d+)x(\d+)/.exec(this.shell('wm size'))
      this.size = match ? [Number(match[1]), Number(match[2])] : [384, 384]
    }
    return this.size
  }

  width() {
    return this.screenSize()[0]
  }

  height() {
    return this.screenSize()[1]
  }

  swipeUp() {
    const h = this.height()
    this.shell(
      `input swipe ${Math.round(h / 2)} ${Math.round(h * 0.75)} ${Math.round(h / 2)} ${Math.round(h * 0.3)} 250`,
    )
  }

  swipeDown() {
    const h = this.height()
    this.shell(
      `input swipe ${Math.round(h / 2)} ${Math.round(h * 0.3)} ${Math.round(h / 2)} ${Math.round(h * 0.75)} 250`,
    )
  }

  /** The swipe that dismisses a screen on Wear OS: from the left part of the screen to the right. */
  swipeRight() {
    const h = this.height()
    this.shell(
      `input swipe ${Math.round(h * 0.1)} ${Math.round(h / 2)} ${Math.round(h * 0.95)} ${Math.round(h / 2)} 250`,
    )
  }

  /**
   * Swipe down until the nodes stay where they are: a list is back at its top.
   * A lazy list leaves the nodes above the screen out of the dump. The bounds
   * of the nodes are compared, not their text.
   */
  async scrollToTop({ swipes = 6 } = {}) {
    const places = async () => (await this.nodes()).map(n => n.bounds.join(',')).join(';')
    let before = await places()
    for (let i = 0; i < swipes; i++) {
      this.swipeDown()
      await sleep(500)
      const after = await places()
      if (after === before) return
      before = after
    }
  }

  key(code) {
    this.shell(`input keyevent ${code}`)
  }
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const decode = value =>
  value
    .replace(/&#10;/g, '\n')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** The `<node>` elements of a uiautomator dump. */
export function parseNodes(xml) {
  const nodes = []
  for (const match of xml.matchAll(/<node\b([^>]*?)\/?>/g)) {
    const attrs = {}
    // The dump writes a value that holds a double quote between single quotes.
    for (const attr of match[1].matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[attr[1]] = decode(attr[2] ?? attr[3])
    }
    const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attrs.bounds ?? '')
    nodes.push({
      text: attrs.text ?? '',
      desc: attrs['content-desc'] ?? '',
      clickable: attrs.clickable === 'true',
      id: attrs['resource-id'] ?? '',
      pkg: attrs.package ?? '',
      className: attrs.class ?? '',
      bounds: bounds ? bounds.slice(1).map(Number) : [0, 0, 0, 0],
    })
  }
  return nodes
}
