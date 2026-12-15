// The check's hands and eyes on the simulator: the UI test of
// e2e/simulator/agent serves commands from a folder, and `Agent` sends them.
// The screen is read from the accessibility tree, and taps and drags go to
// coordinates in it, as in the generated UI tests.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { sleep, waitFor } from '../../lib/env.mjs'

export const AGENT_TEST = 'SimulatorAgentUITests'

/** `XCUIElement.ElementType` raw values the check reads. */
export const TYPE = {
  other: 1,
  application: 2,
  button: 9,
  navigationBar: 21,
  table: 26,
  scrollView: 46,
  staticText: 48,
  cell: 75,
}

/** The types whose labels make up the text of a screen. */
const TEXTUAL = new Set([TYPE.button, TYPE.staticText, TYPE.cell, TYPE.other, 40, 41])

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The gestures that scroll a list, in the order `scroll` tries them: a slow
 * drag in the lower part of the screen; a longer slow drag from another point;
 * a turn of the Digital Crown; a swipe on the app element. A drag can leave
 * the list where it was without an XCTest failure; the others are different
 * inputs for that case. The drags end with a hold, so the list stops where
 * they end; a turn of the crown and a swipe can take it further.
 */
export const GESTURES = ['drag', 'long drag', 'crown', 'swipe']

/** The part of a full turn of the crown that `scroll` turns. */
const CROWN_TURN = 0.1

/** The time a list is given to come to rest after a gesture before the tree is read. */
const SETTLE = 500

/** How long an end of a list that `scroll` found is taken as known. */
const END_KEPT = 30_000

/**
 * How long a gesture's answer is waited for: XCTest waits for the app to idle
 * before and after the event, so a busy app holds it. Past `timeout` the answer
 * is still waited for, `late` longer, before the next command goes out.
 */
const GESTURE_WAIT = { timeout: 20_000, late: 100_000 }

/** Where each element of a tree that has a label or an id is: its key to its top edge. */
function layout(elements) {
  const tops = new Map()
  for (const e of elements) {
    if (e.type === TYPE.application || !(e.label || e.id) || e.w <= 2 || e.h <= 2) continue
    const key = `${e.type}|${e.label}|${e.id}`
    if (!tops.has(key)) tops.set(key, e.y)
  }
  return tops
}

/** A layout as text without its numbers: the same while only a count on screen changes. */
const positions = tops =>
  [...tops].map(([key, y]) => `${key.replace(/\d+/g, '#')}@${Math.round(y)}`).join()

/**
 * How the content moved between two layouts: -1 up (toward the end of the
 * list), 1 down, 0 not at all, NaN when no element is in both (another screen).
 */
function movement(before, after) {
  let up = 0
  let down = 0
  let common = 0
  for (const [key, y] of before) {
    if (!after.has(key)) continue
    common++
    const dy = after.get(key) - y
    if (dy <= -2) up++
    else if (dy >= 2) down++
  }
  if (common === 0) return before.size === 0 && after.size === 0 ? 0 : NaN
  if (up === down) return 0
  return up > down ? -1 : 1
}

/** The project file of a generated shell: `<Name>.xcodeproj` in its folder. */
export function xcodeProject(shellDir) {
  const found = fs.readdirSync(shellDir).find(name => name.endsWith('.xcodeproj'))
  if (!found) throw new Error(`no .xcodeproj in ${shellDir}; run "wear run watchos" first`)
  return found.replace(/\.xcodeproj$/, '')
}

/**
 * Build the project with its UI tests and start the agent test. Resolves when
 * the test serves commands. `logFile` receives the output of both xcodebuild
 * runs.
 */
export async function startAgent({ shellDir, simulator, folder, logFile }) {
  const name = xcodeProject(shellDir)
  const common = [
    '-project',
    `${name}.xcodeproj`,
    '-scheme',
    name,
    '-destination',
    `platform=watchOS Simulator,id=${simulator.udid}`,
    '-configuration',
    'Debug',
    '-derivedDataPath',
    'build',
  ]
  const built = spawnSync('xcodebuild', ['build-for-testing', '-jobs', '2', ...common], {
    cwd: shellDir,
    encoding: 'utf8',
    timeout: 1_800_000,
    maxBuffer: 256 << 20,
  })
  fs.appendFileSync(logFile, `${built.stdout}${built.stderr}`)
  if (built.status !== 0) {
    throw new Error(
      `xcodebuild build-for-testing exited ${built.status}:\n${built.stdout.slice(-2500)}`,
    )
  }
  /** Start the test; resolves with its process and a reader of how it ended. */
  const serve = async () => {
    fs.rmSync(folder, { recursive: true, force: true })
    fs.mkdirSync(folder, { recursive: true })
    const out = fs.openSync(logFile, 'a')
    const child = spawn(
      'xcodebuild',
      [
        'test-without-building',
        ...common,
        '-parallel-testing-enabled',
        'NO',
        `-only-testing:${name}UITests/${AGENT_TEST}`,
      ],
      {
        cwd: shellDir,
        stdio: ['ignore', out, out],
        env: { ...process.env, TEST_RUNNER_WEAR_AGENT_DIR: folder },
      },
    )
    let exited
    child.once('exit', (code, signal) => {
      exited = { code, signal }
      fs.closeSync(out)
    })
    try {
      await waitFor(
        () => {
          if (exited) {
            throw new Error(
              `the agent test ended (${JSON.stringify(exited)}):\n${fs.readFileSync(logFile, 'utf8').slice(-2500)}`,
            )
          }
          return fs.existsSync(path.join(folder, 'ready'))
        },
        'the agent test to serve commands',
        { timeout: 600_000, interval: 1000 },
      )
    } catch (error) {
      child.kill('SIGTERM')
      throw error
    }
    return { child, exited: () => exited }
  }
  const served = await serve()
  return new Agent({ folder, serve, ...served })
}

export class Agent {
  constructor({ folder, serve, child, exited }) {
    this.folder = folder
    this.serve = serve
    this.child = child
    this.exited = exited
    this.restarts = 0
    this.sequence = 0
    this.bundleId = undefined
    this.size = undefined
    /** The sign of a crown turn that moves a list toward its end; `scroll` corrects it. */
    this.crownSign = 1
    /** Where and when `scroll` last found the end of a list: `{ at, time }`. */
    this.end = undefined
    /** A folder for the screenshots of failures; none by default. */
    this.shots = undefined
  }

  /**
   * Send one command and wait for its answer; throws when the agent reports a
   * failure. A test that ended (an app it was asked to start failed to launch,
   * which ends the test) is started again, up to five times in a run, and the
   * command is sent once more.
   */
  async call(op, args = {}, options) {
    for (;;) {
      try {
        return await this.send(op, args, options)
      } catch (error) {
        if (!this.exited() || this.restarts >= 5) throw error
        this.restarts++
        const served = await this.serve()
        this.child = served.child
        this.exited = served.exited
        this.sequence = 0
        if (this.bundleId) await this.send('target', { bundleId: this.bundleId })
      }
    }
  }

  /**
   * Send one command and wait `timeout` for its answer. With `late`, an answer
   * that has not come by then is waited for that much longer before the next
   * command goes out: the test serves its commands one after another, so a
   * command that it still runs holds every later one. A late answer is printed
   * with the time it took.
   */
  async send(op, args = {}, { timeout = 60_000, late = 0 } = {}) {
    const name = `${String(++this.sequence).padStart(8, '0')}.json`
    const inbox = path.join(this.folder, 'in')
    const answer = path.join(this.folder, 'out', name)
    fs.writeFileSync(path.join(inbox, `${name}.tmp`), JSON.stringify({ op, ...args }))
    fs.renameSync(path.join(inbox, `${name}.tmp`), path.join(inbox, name))
    const read = () => {
      if (this.exited()) throw new Error(`the agent test ended: ${JSON.stringify(this.exited())}`)
      return fs.existsSync(answer) ? JSON.parse(fs.readFileSync(answer, 'utf8')) : undefined
    }
    const began = Date.now()
    let reply
    try {
      reply = await waitFor(read, `the agent's answer to ${op}`, { timeout, interval: 60 })
    } catch (error) {
      if (!late || this.exited()) throw error
      reply = await waitFor(read, `the late answer to ${op}`, {
        timeout: late,
        interval: 250,
      }).catch(() => {
        throw new Error(
          `the agent did not answer ${op} within ${Math.round((timeout + late) / 1000)} s: XCTest waits for the app to idle before and after an event`,
        )
      })
    }
    if (Date.now() - began > 10_000)
      console.log(
        `# agent slow (${op}): answered after ${Date.now() - began} ms, ${reply.ms ?? '?'} ms of them in XCTest`,
      )
    fs.rmSync(answer, { force: true })
    if (reply.issues) console.log(`# agent issue (${op}): ${reply.issues.join(' / ')}`)
    if (!reply.ok) throw new Error(`agent ${op}: ${reply.error}`)
    return reply
  }

  /**
   * The app the next commands address. With `fresh`, the test makes a new
   * object for it, which is right while the app is not running.
   */
  async target(bundleId, { fresh = false } = {}) {
    this.bundleId = bundleId
    this.size = undefined
    await this.call('target', { bundleId, fresh })
  }

  async state() {
    return (await this.call('state')).state
  }

  /** Bring the app to the front when it is running; the state the test sees comes back. */
  async activate() {
    return (await this.call('activate', {}, { timeout: 90_000 })).state
  }

  async home() {
    await this.call('home')
  }

  async screenshot(file) {
    await this.call('screenshot', { path: file })
  }

  async stop() {
    if (this.exited()) return
    await this.call('stop').catch(() => undefined)
    await Promise.race([new Promise(resolve => this.child.once('exit', resolve)), sleep(60_000)])
    if (!this.exited()) this.child.kill('SIGTERM')
  }

  /** The accessibility tree of the front app: `{ state, elements, screen }`. */
  async tree() {
    const reply = await this.call('tree', {}, { timeout: 90_000 })
    if (reply.screen) this.size = reply.screen
    return {
      state: reply.state,
      screen: reply.screen,
      elements: reply.elements.map(e => ({
        type: e.type,
        label: e.label,
        id: e.id,
        value: e.value,
        x: e.frame[0],
        y: e.frame[1],
        w: e.frame[2],
        h: e.frame[3],
        enabled: e.enabled,
      })),
    }
  }

  /** Whether the centre of an element lies inside the screen, below the status line. */
  inView(element, screen = this.size, top = 44) {
    if (!screen) return true
    const [, , width, height] = screen
    const cx = element.x + element.w / 2
    const cy = element.y + element.h / 2
    return element.w > 2 && element.h > 2 && cx >= 0 && cx <= width && cy >= top && cy <= height - 6
  }

  /** The labels on screen, in tree order, without a label that repeats the one before. */
  async texts() {
    const { elements, screen } = await this.tree()
    const labels = []
    for (const element of elements) {
      if (!TEXTUAL.has(element.type) || !element.label) continue
      if (!this.inView(element, screen)) continue
      if (labels[labels.length - 1] === element.label) continue
      labels.push(element.label)
    }
    return labels
  }

  /** Save a screenshot under the folder for failures; returns a note for the reason, or nothing. */
  async shoot(name) {
    if (!this.shots) return ''
    fs.mkdirSync(this.shots, { recursive: true })
    const file = path.join(this.shots, `${name.replace(/[^\w-]+/g, '-')}.png`)
    await this.screenshot(file).catch(() => undefined)
    return `; screenshot ${file}`
  }

  /** The tree as `type:label@x,y,w,h` entries, for the message of a failure. */
  async describe(limit = 60) {
    const { elements, state } = await this.tree()
    const shown = elements
      .filter(e => e.label || e.id)
      .slice(0, limit)
      .map(e => `${e.type}:${e.label || e.id}@${[e.x, e.y, e.w, e.h].map(Math.round).join(',')}`)
    return `[${state}] ${shown.join(' ')}`
  }

  /** The labels on screen joined with " | ". */
  async screenText() {
    return (await this.texts()).join(' | ')
  }

  /** Wait until the screen text matches `pattern`; returns the match. */
  waitForText(pattern, description, timeout = 20_000) {
    const regex = pattern instanceof RegExp ? pattern : new RegExp(escape(pattern))
    let seen = ''
    let failed = ''
    return waitFor(
      async () => {
        try {
          seen = await this.screenText()
          failed = ''
        } catch (error) {
          failed = error.message
          throw error
        }
        return regex.exec(seen)
      },
      `${description ?? regex} on screen`,
      { timeout, interval: 400 },
    ).catch(async error => {
      const tree = await this.describe().catch(reason => `not read: ${reason.message}`)
      const read = failed ? `; the last read failed: ${failed.slice(0, 300)}` : ''
      throw new Error(
        `${error.message.split('; last value')[0]}; screen: ${seen.slice(0, 300)}${read}; tree: ${tree}`,
      )
    })
  }

  /** Tap at a point of the screen. */
  async tapAt(x, y) {
    await this.call('tap', { x, y })
  }

  /**
   * Tap the element whose label is exactly `label`. To find it, the list is
   * scrolled toward its end, up to `scroll` times, then toward its start, up to
   * twice that and two more; each way ends early where the list stops moving.
   */
  async tapText(label, { scroll = 5 } = {}) {
    const trail = []
    const ways = [
      ['up', scroll],
      ['down', scroll * 2 + 2],
    ]
    let way = 0
    let moves = 0
    for (;;) {
      const { elements, screen } = await this.tree()
      trail.push(
        elements
          .filter(e => e.type === TYPE.cell && e.label)
          .map(e => `${e.label.slice(0, 14)}@${Math.round(e.y)}`)
          .join(','),
      )
      const node = elements.find(
        e =>
          e.label === label &&
          (e.type === TYPE.button ||
            e.type === TYPE.cell ||
            e.type === TYPE.other ||
            e.type === TYPE.staticText) &&
          this.inView(e, screen, 66),
      )
      if (node) {
        await this.tapAt(Math.round(node.x + node.w / 2), Math.round(node.y + node.h / 2))
        return
      }
      while (way < ways.length && moves >= ways[way][1]) {
        way++
        moves = 0
      }
      if (way === ways.length) break
      const direction = ways[way][0]
      const scrolled = await this.scroll(direction, { elements })
      if (scrolled.moved) moves++
      else {
        way++
        moves = 0
      }
      // The first gesture moving the list is the usual case; anything else is
      // part of the evidence.
      if (scrolled.tried.length > 1 || !scrolled.moved)
        trail.push(`(${direction}: ${scrolled.tried.join(', ')})`)
    }
    const shot = await this.shoot(`no-${label}`)
    const tree = await this.describe(30).catch(reason => `not read: ${reason.message}`)
    throw new Error(
      `no "${label}" on screen: ${(await this.screenText()).slice(0, 300)}; trail: ${trail.join(' / ')}; tree: ${tree}${shot}`,
    )
  }

  /**
   * Tap `label` until `pattern` shows on screen: the effect is awaited and the
   * tap repeated when it does not come.
   */
  async tapUntil(label, pattern, description, { tries = 4, wait = 4000, scroll = 5 } = {}) {
    let last
    for (let attempt = 0; attempt < tries; attempt++) {
      await this.tapText(label, { scroll })
      try {
        return await this.waitForText(pattern, description, wait)
      } catch (error) {
        last = error
      }
    }
    throw new Error(`"${label}" tapped ${tries} times without ${description}: ${last.message}`)
  }

  /**
   * Wait until the screen matches `pattern`, read as it is and then scrolled
   * back to its top.
   */
  async readAtTop(pattern, description, timeout = 20_000) {
    let seen = ''
    return waitFor(
      async () => {
        seen = await this.screenText()
        const shown = pattern.exec(seen)
        if (shown) return shown
        await this.scrollToTop()
        seen = await this.screenText()
        return pattern.exec(seen)
      },
      `${description} at the top of the screen`,
      { timeout, interval: 300 },
    ).catch(error => {
      throw new Error(`${error.message.split('; last value')[0]}; screen: ${seen.slice(0, 300)}`)
    })
  }

  /**
   * Go back until `pattern` shows on screen: the button of the navigation bar,
   * then the swipe from the left edge, as a tap during a transition is lost.
   */
  async backUntil(pattern, description, { tries = 4, wait = 4000 } = {}) {
    let last
    for (let attempt = 0; attempt < tries; attempt++) {
      const how = await this.back(attempt % 2 === 1)
      try {
        const match = await this.waitForText(pattern, description, wait)
        match.how = how
        return match
      } catch (error) {
        last = error
      }
    }
    throw new Error(`Back ${tries} times without ${description}: ${last.message}`)
  }

  async dragBy(dx, dy, { velocity = 'slow', from } = {}) {
    if (!this.size) await this.tree()
    const [, , width, height] = this.size ?? [0, 0, 208, 248]
    const start = from ?? [Math.round(width / 2), Math.round(height * 0.72)]
    return this.call('drag', { x: start[0], y: start[1], dx, dy, velocity }, GESTURE_WAIT)
  }

  /**
   * One gesture that scrolls the list: `up` moves the content up, toward the
   * end of the list. `turns` scales the crown's turn. Resolves with the time
   * the test spent on it.
   */
  /**
   * Turns the crown forward by `turns` steps, the direction that scrolls a
   * system alert toward its end, whatever `scroll` learned from a list.
   */
  async crown(turns) {
    return (await this.call('crown', { delta: CROWN_TURN * turns }, GESTURE_WAIT)).ms
  }

  async gesture(kind, direction, turns = 1) {
    const up = direction === 'up'
    let reply
    if (kind === 'drag') reply = await this.dragBy(0, up ? -60 : 60)
    else if (kind === 'long drag') {
      if (!this.size) await this.tree()
      const [, , width, height] = this.size ?? [0, 0, 208, 248]
      const from = [Math.round(width / 2), Math.round(height * (up ? 0.6 : 0.3))]
      reply = await this.dragBy(0, up ? -80 : 80, { from })
    } else if (kind === 'crown')
      reply = await this.call(
        'crown',
        { delta: (up ? 1 : -1) * this.crownSign * CROWN_TURN * turns },
        GESTURE_WAIT,
      )
    else reply = await this.call('swipe', { direction }, GESTURE_WAIT)
    return reply.ms
  }

  /**
   * Scroll the list one step and check in the tree that it moved: `up` moves
   * the content up, toward the end of the list. The gestures of `GESTURES` are
   * tried in turn until one moves the list the way asked. None moving it is
   * the end of the list: four different gestures agree. The end found last
   * is remembered by the layout on screen for `END_KEPT`, so a scroll asked
   * again from there, the same way, sends no gesture (a wait that scrolls to
   * the top before each read). Resolves with `{ moved, tried }`,
   * `tried` one note per gesture; a list moved by another gesture than the
   * first is printed. `elements` is a tree read just before.
   */
  async scroll(direction, { elements } = {}) {
    const want = direction === 'up' ? -1 : 1
    const before = layout(elements ?? (await this.tree()).elements)
    const at = `${direction} ${positions(before)}`
    if (this.end?.at === at && Date.now() - this.end.time < END_KEPT)
      return { moved: false, tried: ['the end found before'] }
    const tried = []
    for (const kind of GESTURES) {
      let ms = await this.gesture(kind, direction)
      await sleep(SETTLE)
      let moved = movement(before, layout((await this.tree()).elements))
      if (kind === 'crown' && moved === -want) {
        // The sign of a turn that scrolls a list a given way is learned from
        // the first turn: the turn back goes past where the list was.
        this.crownSign = -this.crownSign
        tried.push(`crown went the other way (${ms} ms)`)
        ms = await this.gesture(kind, direction, 2)
        await sleep(SETTLE)
        moved = movement(before, layout((await this.tree()).elements))
      }
      const ok = moved === want || Number.isNaN(moved)
      tried.push(`${kind} ${ok ? 'moved it' : 'did not move it'} (${ms} ms)`)
      if (ok) {
        if (tried.length > 1) console.log(`# scroll ${direction}: ${tried.join(', ')}`)
        this.end = undefined
        return { moved: true, tried }
      }
    }
    this.end = { at, time: Date.now() }
    return { moved: false, tried }
  }

  /** Move the list toward its end (content moves up); resolves with what `scroll` found. */
  swipeUp() {
    return this.scroll('up')
  }

  /** Move the list toward its start; resolves with what `scroll` found. */
  swipeDown() {
    return this.scroll('down')
  }

  /** Scroll toward the start until the list stops moving. */
  async scrollToTop({ swipes = 8 } = {}) {
    for (let i = 0; i < swipes; i++) {
      if (!(await this.scroll('down')).moved) return
    }
  }

  /**
   * Back out of a pushed screen with the button of the navigation bar, or with
   * the swipe from the left edge when the bar shows none.
   */
  async back(edge = false) {
    const { elements, screen } = await this.tree()
    const width = screen ? screen[2] : 208
    // The back button sits at the top left, inside the navigation bar when the tree has one.
    const bar = elements.find(e => e.type === TYPE.navigationBar)
    const inBar = e =>
      bar
        ? e.x >= bar.x - 1 && e.y >= bar.y - 1 && e.y + e.h <= bar.y + bar.h + 1
        : e.y + e.h / 2 < 64
    const inside = elements
      .filter(e => e.type === TYPE.button && inBar(e) && e.x + e.w / 2 < width / 2)
      .sort((x, y) => x.x - y.x)[0]
    if (inside && !edge) {
      await this.tapAt(Math.round(inside.x + inside.w / 2), Math.round(inside.y + inside.h / 2))
      return 'button'
    }
    const height = screen ? screen[3] : 248
    await this.call('drag', {
      x: 1,
      y: Math.round(height / 2),
      dx: Math.round(width * 0.8),
      dy: 0,
      velocity: 'fast',
    })
    return 'edge swipe'
  }
}
