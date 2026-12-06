// Finds a Chrome/Chromium, starts it headless with a fresh profile, and speaks
// the DevTools protocol over one WebSocket (browser target, flattened sessions).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { artifactsDir, sleep, waitFor } from './env.mjs'

const MAC_APPS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
]
const PATH_NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']

const onPath = name => {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.join(dir, name)
    try {
      fs.accessSync(file, fs.constants.X_OK)
      if (fs.statSync(file).isFile()) return file
    } catch {
      // Not here.
    }
  }
  return undefined
}

/** The browser executable: `CHROME_PATH`, a macOS application, or a name on PATH. */
export function findBrowser() {
  const fromEnv = process.env.CHROME_PATH
  if (fromEnv) {
    if (!fs.existsSync(fromEnv))
      throw new Error(`CHROME_PATH is set to ${fromEnv}, which does not exist.`)
    return fromEnv
  }
  for (const app of MAC_APPS) if (fs.existsSync(app)) return app
  for (const name of PATH_NAMES) {
    const found = onPath(name)
    if (found) return found
  }
  return undefined
}

export const NO_BROWSER_MESSAGE =
  'No Chrome or Chromium was found. Install one, or set CHROME_PATH to its executable ' +
  `(looked for ${MAC_APPS.join(', ')} and ${PATH_NAMES.join(', ')} on PATH). ` +
  'Set E2E_SKIP_WITHOUT_BROWSER=1 to skip these checks on a machine that cannot have a browser.'

/** A page or frame target: send protocol commands, evaluate, wait, screenshot, collect errors. */
export class Page {
  constructor(browser, sessionId, targetId) {
    this.browser = browser
    this.sessionId = sessionId
    this.targetId = targetId
    this.listeners = []
    this.errors = []
    this.closed = false
  }

  send(method, params = {}, timeout = 15000) {
    return this.browser.send(method, params, this.sessionId, timeout)
  }

  /** Subscribe to protocol events of this target; returns an unsubscribe function. */
  on(handler) {
    this.listeners.push(handler)
    return () => {
      this.listeners = this.listeners.filter(h => h !== handler)
    }
  }

  /** Evaluate an expression in the page; the value is returned by value. Throws on an exception. */
  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (response.exceptionDetails) {
      const d = response.exceptionDetails
      throw new Error(`evaluation failed: ${d.exception?.description ?? d.text}`.slice(0, 400))
    }
    return response.result.value
  }

  waitFor(fn, description, options) {
    return waitFor(fn, description, options)
  }

  /** Wait until an expression evaluates truthy in the page. */
  waitForExpression(expression, description, options) {
    return waitFor(() => this.evaluate(expression), description, options)
  }

  async navigate(url) {
    const result = await this.send('Page.navigate', { url })
    if (result.errorText) throw new Error(`navigation to ${url} failed: ${result.errorText}`)
  }

  async reload() {
    await this.send('Page.reload')
  }

  /** Save a PNG into `e2e/.artifacts/`; returns the file path. */
  async screenshot(name) {
    fs.mkdirSync(artifactsDir, { recursive: true })
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    const file = path.join(artifactsDir, `${name}.png`)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    return file
  }

  /** Uncaught exceptions and console/log errors seen since the last call. */
  takeErrors() {
    const taken = this.errors
    this.errors = []
    return taken
  }

  /** Throw when the page reported an error; the message lists them. */
  expectNoErrors(what = 'page') {
    const errors = this.takeErrors()
    if (errors.length > 0) {
      throw new Error(
        `${what} reported ${errors.length} error(s): ${errors.map(e => `[${e.source}] ${e.text}`).join(' ;; ')}`.slice(
          0,
          1200,
        ),
      )
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    await this.browser
      .send('Target.closeTarget', { targetId: this.targetId }, undefined, 3000)
      .catch(() => undefined)
  }

  /** Stop talking to a frame target; the frame itself stays where it is. */
  async detach() {
    this.closed = true
    this.browser.sessions.delete(this.sessionId)
    await this.browser
      .send('Target.detachFromTarget', { sessionId: this.sessionId }, undefined, 3000)
      .catch(() => undefined)
  }

  _dispatch(message) {
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails
      this.errors.push({
        source: 'exception',
        text: (d.exception?.description ?? d.text ?? '').slice(0, 300),
      })
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const text = params.args.map(a => a.value ?? a.description ?? '').join(' ')
      this.errors.push({ source: 'console', text: text.slice(0, 300) })
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      const { text, url } = params.entry
      // A browser asking for the site icon is not a page fault.
      if (!/favicon\.ico/.test(url ?? '') && !/favicon\.ico/.test(text)) {
        this.errors.push({ source: params.entry.source, text: text.slice(0, 300) })
      }
    }
    for (const handler of this.listeners.slice()) handler(message)
  }
}

/**
 * One WebSocket that speaks the DevTools protocol: commands with answers by
 * id, and events handed to `_onEvent`. A browser uses it with target
 * sessions; Node's inspector (`connectInspector`) speaks the same protocol on
 * a socket of its own.
 */
export class Connection {
  constructor(ws, what = 'the browser') {
    this.ws = ws
    this.nextId = 0
    this.pending = new Map()
    ws.onmessage = event => this._onMessage(JSON.parse(event.data))
    ws.onclose = () => {
      for (const { reject } of this.pending.values())
        reject(new Error(`the connection to ${what} closed`))
      this.pending.clear()
    }
  }

  send(method, params = {}, sessionId, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} got no answer within ${timeout} ms`))
      }, timeout)
      this.pending.set(id, {
        resolve: value => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: error => {
          clearTimeout(timer)
          reject(error)
        },
        method,
      })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  _onMessage(message) {
    if (message.id !== undefined) {
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`))
      else entry.resolve(message.result ?? {})
      return
    }
    this._onEvent(message)
  }

  _onEvent() {}
}

/** Speaks to the inspector of a Node process at `url` (`ws://127.0.0.1:<port>/<id>`). */
export async function connectInspector(url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error(`could not connect to ${url}`))
  })
  const connection = new Connection(ws, 'the inspector')
  const listeners = []
  connection._onEvent = message => {
    for (const handler of listeners.slice()) handler(message)
  }
  return {
    send: (method, params) => connection.send(method, params),
    /** Subscribe to protocol events; returns an unsubscribe function. */
    on(handler) {
      listeners.push(handler)
      return () => listeners.splice(listeners.indexOf(handler), 1)
    },
    close: () => ws.close(),
  }
}

export class Browser extends Connection {
  constructor({ child, profile, ws }) {
    super(ws)
    this.child = child
    this.profile = profile
    this.sessions = new Map()
    this.exited = false
    child.once('exit', () => {
      this.exited = true
    })
  }

  _onEvent(message) {
    const page = message.sessionId ? this.sessions.get(message.sessionId) : undefined
    page?._dispatch(message)
  }

  async _attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true })
    const page = new Page(this, sessionId, targetId)
    this.sessions.set(sessionId, page)
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await page.send(`${domain}.enable`)
    return page
  }

  /** Open a tab (optionally at a URL) with a fixed viewport and attach to it. */
  async newPage({ url = 'about:blank', width = 1280, height = 760 } = {}) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' })
    const page = await this._attach(targetId)
    await page.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })
    if (url !== 'about:blank') await page.navigate(url)
    return page
  }

  /** Targets of other types (frames in other processes) whose URL matches. */
  async frameTargets(match) {
    const { targetInfos } = await this.send('Target.getTargets')
    return targetInfos.filter(t => t.type === 'iframe' && match(t.url))
  }

  /** Attach to an out-of-process frame target found by URL. */
  async attachFrame(match, description, timeout = 15000) {
    const target = await waitFor(async () => (await this.frameTargets(match))[0], description, {
      timeout,
    })
    return this._attach(target.targetId)
  }

  /** Stop the browser and remove its profile. Safe to call twice. */
  async close() {
    try {
      this.ws.close()
    } catch {
      // Already closed.
    }
    if (!this.exited) {
      killGroup(this.child, 'SIGTERM')
      const ended = await Promise.race([
        new Promise(resolve => this.child.once('exit', () => resolve(true))),
        sleep(4000).then(() => false), // bounded wait for the process to leave; not a condition we can observe otherwise
      ])
      if (!ended) killGroup(this.child, 'SIGKILL')
    }
    fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

function killGroup(child, signal) {
  try {
    // The browser is started in its own process group so its helpers go with it.
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal)
    else child.kill(signal)
  } catch {
    // Already gone.
  }
}

const liveBrowsers = new Set()
process.on('exit', () => {
  // Last resort when a check dies without cleaning up; synchronous work only.
  for (const browser of liveBrowsers) {
    killGroup(browser.child, 'SIGKILL')
    fs.rmSync(browser.profile, { recursive: true, force: true })
  }
})

/**
 * Start a headless browser with a fresh profile and a debugging port the OS
 * picks (the browser reports it in `DevToolsActivePort` inside the profile).
 */
export async function launchBrowser() {
  const executable = findBrowser()
  if (!executable) throw new Error(NO_BROWSER_MESSAGE)
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-profile-'))
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-background-networking',
    '--hide-scrollbars',
    'about:blank',
  ]
  // Hosted CI images restrict unprivileged user namespaces, which the sandbox needs.
  if (process.env.CI || process.env.E2E_NO_SANDBOX)
    args.unshift('--no-sandbox', '--disable-dev-shm-usage')
  const child = spawn(executable, args, { stdio: 'ignore', detached: process.platform !== 'win32' })
  const early = new Promise((_, reject) => child.once('error', reject))
  const record = { child, profile }
  liveBrowsers.add(record)
  try {
    const endpoint = await Promise.race([
      early,
      waitFor(
        () => {
          if (child.exitCode !== null)
            throw new Error(`the browser exited with code ${child.exitCode}`)
          const [port, wsPath] = fs
            .readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8')
            .split('\n')
          return port && wsPath ? `ws://127.0.0.1:${port}${wsPath}` : undefined
        },
        `the browser to report its debugging port (${executable})`,
        { timeout: 30000 },
      ),
    ])
    const ws = new WebSocket(endpoint)
    await new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = () => reject(new Error(`could not connect to ${endpoint}`))
    })
    const browser = new Browser({ child, profile, ws })
    record.child = child
    const close = browser.close.bind(browser)
    browser.close = async () => {
      await close()
      liveBrowsers.delete(record)
    }
    return browser
  } catch (error) {
    killGroup(child, 'SIGKILL')
    fs.rmSync(profile, { recursive: true, force: true })
    liveBrowsers.delete(record)
    throw error
  }
}
