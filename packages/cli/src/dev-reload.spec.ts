import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { addPlatform, platformContext } from './commands/add'
import { startDevServer } from './commands/dev'
import type { DevServer, DeviceBuild } from './commands/dev'
import { projectShellFingerprint, shellMismatchMessage } from './commands/dev-fingerprint'
import { parseConsoleLine, startDevTarget } from './commands/dev-target'
import type { DevTargetDeps, DevTargetSession } from './commands/dev-target'
import {
  BUNDLE_ID_HEADER,
  createSessionRegistry,
  isCommand,
  isDisplayInstruction,
  reloadInstruction,
  parseHello,
} from './commands/dev-sessions'
import { initProject } from './commands/init'
import { buildDeviceBundle, syncProject } from './commands/sync'
import type { StreamExit, StreamHandle } from './exec'
import { getPlatformDefinition } from './platforms'

// Nothing here needs a package's `dist`: the test apps import nothing, and the
// preview page is built from the sources.
const PREVIEW_ENTRY = stagePreviewEntry()
const WAIT = 30000

const APP = [
  "const greeting = 'hello'",
  'class Greeter {',
  '  constructor(name) {',
  '    this.name = name',
  '  }',
  '  say(prefix = greeting) {',
  '    return `${prefix} ${this.name}`',
  '  }',
  '}',
  'const make = name => new Greeter(name)',
  'if (__WEAR_DEV__) {',
  "  globalThis.devFlag = 'dev'",
  '}',
  "globalThis.said = make('world').say()",
  '',
].join('\n')

const until = async (condition: () => boolean, what: string, ms = 15000): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (condition()) {
      return
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}`)
}

interface Answer {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

const request = (
  port: number,
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method: init.method ?? 'GET',
        agent: false,
        headers: init.headers,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk as Buffer))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })

const makeProject = (source = APP): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-reload-'))
  initProject({ projectDir: dir, appName: 'Reload App', appId: 'com.example.reload' })
  fs.writeFileSync(path.join(dir, 'app/app.js'), source)
  return dir
}

// ---------------------------------------------------------------------------
// The session registry: instructions next to commands

describe('channel instructions in the session registry', () => {
  const make = () => {
    let counter = 0
    return createSessionRegistry({ newId: () => `s${++counter}` })
  }
  const hello = (clientId: string, transport?: 'console') => ({
    clientId,
    platform: 'wearos',
    protocolVersion: 1,
    ...(transport ? { transport } : {}),
  })

  it('accepts and counts an instruction without treating it as an invalid command', async () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    expect(registry.sendInstruction(id, { channel: 'reload', bundle: '4' })).toBe('queued')
    expect(registry.stats(id)).toMatchObject({ queued: 1, instructions: 1, invalidCommands: 0 })
    expect(await registry.takeCommands(id, 0)).toEqual([{ channel: 'reload', bundle: '4' }])
    registry.close()
  })

  it('refuses a malformed instruction and an unknown session', () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    expect(registry.sendInstruction(id, { channel: 'reload', bundle: '../etc' })).toBe('invalid')
    expect(registry.sendInstruction(id, { channel: 'reload' })).toBe('invalid')
    expect(registry.sendInstruction(id, { channel: 'other', bundle: '1' })).toBe('invalid')
    expect(registry.sendInstruction(id, { type: 'x', channel: 'reload', bundle: '1' })).toBe(
      'invalid',
    )
    expect(registry.sendInstruction('nope', { channel: 'reload', bundle: '1' })).toBe('unknown')
    expect(registry.stats(id)).toMatchObject({ queued: 0, instructions: 0, invalidCommands: 4 })
    registry.close()
  })

  it("carries keepSnapshot only as true, the mark of a test run's reload", async () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    expect(registry.sendInstruction(id, { channel: 'reload', bundle: '1', keepSnapshot: 1 })).toBe(
      'invalid',
    )
    expect(
      registry.sendInstruction(id, { channel: 'reload', bundle: '1', keepSnapshot: false }),
    ).toBe('invalid')
    expect(registry.sendInstruction(id, reloadInstruction({ id: '5', keepSnapshot: true }))).toBe(
      'queued',
    )
    expect(await registry.takeCommands(id, 0)).toEqual([
      { channel: 'reload', bundle: '5', keepSnapshot: true },
    ])
    expect(reloadInstruction({ id: '6' })).toEqual({ channel: 'reload', bundle: '6' })
    registry.close()
  })

  it('does not let a tool send an instruction as a command', () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    expect(isCommand({ type: 'back' })).toBe(true)
    expect(isCommand({ type: 'back', channel: 'reload', bundle: '1' })).toBe(false)
    expect(registry.sendCommand(id, { type: 'back', channel: 'reload', bundle: '1' })).toBe(
      'invalid',
    )
    expect(registry.stats(id)).toMatchObject({ queued: 0 })
    registry.close()
  })

  it("queues a tool's display instruction for the shell, and no other key with it", async () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    expect(isDisplayInstruction({ channel: 'display', state: 'dimmed' })).toBe(true)
    expect(isDisplayInstruction({ channel: 'display', state: 'off' })).toBe(false)
    expect(isDisplayInstruction({ channel: 'display', state: 'on', bundle: '1' })).toBe(false)
    expect(isDisplayInstruction({ channel: 'reload', bundle: '1' })).toBe(false)
    expect(registry.sendDisplay(id, { channel: 'display', state: 'dimmed' })).toBe('queued')
    expect(registry.sendDisplay('nope', { channel: 'display', state: 'on' })).toBe('unknown')
    expect(registry.stats(id)).toMatchObject({ queued: 1, instructions: 1 })
    expect(await registry.takeCommands(id, 0)).toEqual([{ channel: 'display', state: 'dimmed' }])
    registry.close()
  })

  it('keeps instructions and commands in the order they were queued', async () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    registry.sendCommand(id, { type: 'a' })
    registry.sendInstruction(id, { channel: 'reload', bundle: '2' })
    registry.sendCommand(id, { type: 'b' })
    expect(await registry.takeCommands(id, 0)).toEqual([
      { type: 'a' },
      { channel: 'reload', bundle: '2' },
      { type: 'b' },
    ])
    registry.close()
  })

  it('delivers the instruction to a waiting poll together with the commands that follow', async () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    const waiting = registry.takeCommands(id, 5000)
    registry.broadcastInstruction({ channel: 'reload', bundle: '2' })
    await expect(waiting).resolves.toEqual([{ channel: 'reload', bundle: '2' }])
    registry.close()
  })

  it('replaces a queued reload by a newer one, so an older build is never delivered after it', async () => {
    const registry = make()
    const { id } = registry.hello(hello('c1'))
    registry.sendCommand(id, { type: 'a' })
    registry.broadcastInstruction({ channel: 'reload', bundle: '2' })
    registry.sendCommand(id, { type: 'b' })
    registry.broadcastInstruction({ channel: 'reload', bundle: '3' })
    expect(await registry.takeCommands(id, 0)).toEqual([
      { type: 'a' },
      { type: 'b' },
      { channel: 'reload', bundle: '3' },
    ])
    expect(registry.stats(id)?.instructions).toBe(2)
    registry.close()
  })

  it('broadcasts to HTTP sessions and not to the sessions a console client speaks for', async () => {
    const registry = make()
    const a = registry.hello(hello('a'))
    const b = registry.hello(hello('b', 'console'))
    const c = registry.hello(hello('c'))
    expect(registry.broadcastInstruction({ channel: 'reload', bundle: '5' })).toBe(2)
    expect(await registry.takeCommands(a.id, 0)).toHaveLength(1)
    expect(await registry.takeCommands(b.id, 0)).toEqual([])
    expect(await registry.takeCommands(c.id, 0)).toHaveLength(1)
    registry.close()
  })

  it('reads the shell fingerprint of a hello only when it is 16 hex digits', () => {
    const base = { clientId: 'c', platform: 'wearos', protocolVersion: 1 }
    expect(parseHello({ ...base, shell: '0123456789abcdef' })).toEqual({
      ...base,
      shell: '0123456789abcdef',
    })
    for (const shell of ['0123456789ABCDEF', '0123456789abcde', '0123456789abcdef0', 7, '']) {
      expect(parseHello({ ...base, shell })).toEqual(base)
    }
  })

  it('broadcasts only to the sessions the filter accepts, with their fingerprints', async () => {
    const registry = make()
    const a = registry.hello({ ...hello('a'), shell: '0123456789abcdef' })
    const b = registry.hello(hello('b'))
    const seen: [string, string | undefined][] = []
    const count = registry.broadcastInstruction(
      { channel: 'reload', bundle: '5' },
      (session, shell) => {
        seen.push([session.id, shell])
        return shell === '0123456789abcdef'
      },
    )
    expect(count).toBe(1)
    expect(seen).toEqual([
      [a.id, '0123456789abcdef'],
      [b.id, undefined],
    ])
    expect(await registry.takeCommands(a.id, 0)).toHaveLength(1)
    expect(await registry.takeCommands(b.id, 0)).toEqual([])
    registry.close()
  })

  it('a hello over HTTP cannot claim the console transport', () => {
    expect(
      parseHello({ clientId: 'c', platform: 'wearos', protocolVersion: 1, transport: 'console' }),
    ).toEqual({ clientId: 'c', platform: 'wearos', protocolVersion: 1 })
  })

  it('a hello again drops protocol commands but keeps the newest queued reload', async () => {
    const registry = make()
    const first = registry.hello(hello('c1'))
    registry.sendCommand(first.id, { type: 'old' })
    registry.broadcastInstruction({ channel: 'reload', bundle: '2' })
    // The app restarted on build 1 while build 2 was queued: it must still get build 2.
    const second = registry.hello(hello('c1'))
    expect(second.id).toBe(first.id)
    expect(await registry.takeCommands(second.id, 0)).toEqual([{ channel: 'reload', bundle: '2' }])
    registry.close()
  })
})

// ---------------------------------------------------------------------------
// The dev server: the device bundle and the routes

describe('the device bundle of the dev server', () => {
  let dir: string
  let tmp: string
  let lines: string[]
  let server: DevServer | undefined

  const start = async (options: { deviceBundle?: boolean } = { deviceBundle: true }) => {
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: tmp,
      deviceBundleDelayMs: 250,
      log: line => lines.push(line),
      ...options,
    })
    return server
  }
  const edit = (text: string): void => fs.writeFileSync(path.join(dir, 'app/app.js'), text)
  const helloAs = async (
    running: DevServer,
    clientId = 'device-1',
    bundle?: string,
    // The fingerprint the app reports: the project's by default, `null` for none.
    shell?: string | null,
  ): Promise<string> => {
    const answer = await request(
      running.port,
      `/__wear/device/hello?token=${running.deviceToken}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientId,
          platform: 'wearos',
          protocolVersion: 1,
          ...(bundle === undefined ? {} : { bundle }),
          ...(shell === null ? {} : { shell: shell ?? projectShellFingerprint(dir, 'wearos') }),
        }),
      },
    )
    expect(answer.status).toBe(200)
    return (JSON.parse(answer.body) as { sessionId: string }).sessionId
  }
  const bundleUrl = (running: DevServer, session: string, token = running.deviceToken): string =>
    `/__wear/device/bundle?token=${token}&session=${session}`

  beforeEach(() => {
    dir = makeProject()
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-reload-tmp-'))
    fs.writeFileSync(path.join(tmp, 'devtools.js'), 'globalThis.WearDevtools = {}\n')
    fs.writeFileSync(path.join(tmp, 'devtools.css'), '\n')
    lines = []
    server = undefined
  })
  afterEach(async () => {
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it(
    'builds the ES5 device bundle, with the development flag defined, next to the browser bundle',
    async () => {
      const running = await start()
      const build = running.deviceBundles.current() as DeviceBuild
      expect(build.id).toBe('1')
      // What the lowering removes is gone from the device bundle...
      expect(build.code.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(
        /\bclass\b|=>|`|\bconst\b|\blet\b/,
      )
      expect(build.code).toContain('function Greeter(')
      // ...the development flag is defined, so the hooks are on...
      expect(build.code).toContain('if (true)')
      expect(build.code).not.toContain('__WEAR_DEV__')
      // ...and the browser bundle is not lowered.
      const browser = await request(running.port, '/__wear/app.js', {
        headers: { host: `127.0.0.1:${running.port}` },
      })
      expect(browser.body).toMatch(/\bclass Greeter\b|=>/)
      expect(build.code).not.toBe(browser.body)
    },
    WAIT,
  )

  it(
    'serves each session the script its shell loads, under one build id',
    async () => {
      const config = JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8'))
      config.wearos = { engine: 'rhino' }
      fs.writeFileSync(path.join(dir, 'wear.config.json'), JSON.stringify(config))
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      const running = await start()
      const hello = async (platform: string): Promise<string> => {
        const answer = await request(
          running.port,
          `/__wear/device/hello?token=${running.deviceToken}`,
          {
            method: 'POST',
            body: JSON.stringify({
              clientId: `device-${platform}`,
              platform,
              protocolVersion: 1,
              shell: projectShellFingerprint(dir, platform),
            }),
          },
        )
        return (JSON.parse(answer.body) as { sessionId: string }).sessionId
      }
      const watchos = await request(running.port, bundleUrl(running, await hello('watchos')))
      const wearos = await request(running.port, bundleUrl(running, await hello('wearos')))
      // The script that is not lowered goes to watchOS, the lowered one to the Rhino shell of Wear OS...
      expect(watchos.body).toMatch(/Greeter = class/)
      expect(watchos.body).toContain('=>')
      expect(wearos.body.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/\bclass\b|=>|`/)
      expect(wearos.body).toContain('function Greeter(')
      // ...each with the content id its first line declares, under one build id.
      expect(watchos.headers[BUNDLE_ID_HEADER.toLowerCase()]).toBe('1')
      expect(wearos.headers[BUNDLE_ID_HEADER.toLowerCase()]).toBe('1')
      expect(watchos.body.split('\n')[0]).not.toBe(wearos.body.split('\n')[0])
      expect(running.deviceBundles.current()?.code).toBe(watchos.body)
      // A later build replaces both.
      edit(APP.replace("'world'", "'there'"))
      await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
      const again = await request(running.port, bundleUrl(running, await hello('wearos')))
      expect(again.headers[BUNDLE_ID_HEADER.toLowerCase()]).toBe('2')
      expect(again.body).toContain('there')
      expect(again.body).toContain('function Greeter(')
    },
    WAIT,
  )

  it(
    'builds it again after a source change and gives each build its own id',
    async () => {
      const running = await start()
      edit(APP.replace("'world'", "'there'"))
      await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
      expect(running.deviceBundles.current()?.code).toContain('there')
      expect(lines.some(line => /device build 2 .*no device session/.test(line))).toBe(true)
    },
    WAIT,
  )

  it(
    'tells a subscriber about each build after the first, newest id last',
    async () => {
      const running = await start()
      const seen: string[] = []
      const stop = running.deviceBundles.subscribe(build => seen.push(build.id))
      edit(APP.replace("'world'", "'there'"))
      await until(() => seen.length === 1, 'build 2')
      stop()
      edit(APP.replace("'world'", "'again'"))
      await until(() => running.deviceBundles.current()?.id === '3', 'build 3')
      expect(seen).toEqual(['2'])
    },
    WAIT,
  )

  it(
    'keeps the build and delivers nothing when the source does not build',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      edit('function (')
      await until(() => lines.some(line => line.startsWith('build failed')), 'the build error')
      await new Promise(resolve => setTimeout(resolve, 600))
      expect(running.deviceBundles.current()?.id).toBe('1')
      expect(running.sessions.stats(session)).toMatchObject({ queued: 0, instructions: 0 })
    },
    WAIT,
  )

  it('reports a device build that fails and delivers nothing', async () => {
    const running = await start()
    const session = await helloAs(running)
    const reports: unknown[] = []
    const stream = http.get(
      {
        host: '127.0.0.1',
        port: running.port,
        path: `/__wear/events?token=${tokenOfPage(await page(running))}`,
        agent: false,
      },
      res => {
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => reports.push(chunk))
      },
    )
    // Larger than a development build loads: the browser build is fine, the device build is refused.
    edit(`globalThis.big = '${'x'.repeat(9 * 1024 * 1024)}'\n`)
    await until(
      () => lines.some(line => line.startsWith('device build failed')),
      'the report',
      25000,
    )
    expect(lines.join('\n')).toMatch(/9\.\d MB; a development build loads at most 8 MB/)
    expect(lines.join('\n')).toContain('the device keeps running the previous build')
    expect(running.deviceBundles.current()?.id).toBe('1')
    expect(running.sessions.stats(session)).toMatchObject({ queued: 0, instructions: 0 })
    await until(() => reports.join('').includes('device build failed'), 'the page report')
    stream.destroy()
  }, 60000)

  const page = async (running: DevServer): Promise<string> =>
    (await request(running.port, '/', { headers: { host: `127.0.0.1:${running.port}` } })).body
  const tokenOfPage = (html: string): string => /events\?token=([0-9a-f]+)/.exec(html)?.[1] ?? ''

  it(
    'sends a pushed script as a build, whose reload keeps the snapshot when asked to',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      const kept = running.deviceBundles.push('var x = 1\n', { keepSnapshot: true })
      expect(running.deviceBundles.current()).toBe(kept)
      expect(await running.sessions.takeCommands(session, 0)).toEqual([
        { channel: 'reload', bundle: kept.id, keepSnapshot: true },
      ])
      const plain = running.deviceBundles.push('var x = 2\n')
      expect(await running.sessions.takeCommands(session, 0)).toEqual([
        { channel: 'reload', bundle: plain.id },
      ])
      // A source change after a run sends the reload it always sent.
      edit(APP.replace("'world'", "'again'"))
      await until(() => running.deviceBundles.current() !== plain, 'the next device build')
      expect(await running.sessions.takeCommands(session, 0)).toEqual([
        { channel: 'reload', bundle: running.deviceBundles.current()?.id },
      ])
    },
    WAIT,
  )

  it(
    'serves the bundle with its build id, to a device with the token and a known session',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      const answer = await request(running.port, bundleUrl(running, session))
      expect(answer.status).toBe(200)
      expect(answer.headers[BUNDLE_ID_HEADER.toLowerCase()]).toBe('1')
      expect(answer.headers['content-type']).toContain('text/javascript')
      expect(answer.headers['content-length']).toBe(String(Buffer.byteLength(answer.body)))
      expect(answer.body).toBe(running.deviceBundles.current()?.code)
    },
    WAIT,
  )

  it(
    'refuses the bundle route without the device token, to a browser, for an unknown session or a foreign Host',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      const wrongToken = await request(running.port, bundleUrl(running, session, 'wrong'))
      expect(wrongToken.status).toBe(403)
      const pageToken = tokenOfPage(await page(running))
      expect((await request(running.port, bundleUrl(running, session, pageToken))).status).toBe(403)
      const browser = await request(running.port, bundleUrl(running, session), {
        headers: { 'Sec-Fetch-Site': 'same-origin' },
      })
      expect(browser.status).toBe(403)
      expect(browser.body).toContain('browser-request')
      const origin = await request(running.port, bundleUrl(running, session), {
        headers: { Origin: `http://127.0.0.1:${running.port}` },
      })
      expect(origin.status).toBe(403)
      expect((await request(running.port, bundleUrl(running, 'nope'))).status).toBe(404)
      const foreign = await request(running.port, bundleUrl(running, session), {
        headers: { Host: 'example.com' },
      })
      expect(foreign.status).toBe(403)
      expect(foreign.body).toContain('forbidden-host')
      const post = await request(running.port, bundleUrl(running, session), { method: 'POST' })
      expect(post.status).toBe(405)
      for (const answer of [wrongToken, browser, origin, foreign]) {
        expect(answer.body).not.toContain('function Greeter')
      }
    },
    WAIT,
  )

  it(
    'has no bundle to serve when the server keeps none',
    async () => {
      const running = await start({ deviceBundle: false })
      expect(running.deviceBundles.current()).toBeUndefined()
      const session = await helloAs(running)
      const answer = await request(running.port, bundleUrl(running, session))
      expect(answer.status).toBe(404)
      edit(APP.replace("'world'", "'there'"))
      await new Promise(resolve => setTimeout(resolve, 1000))
      expect(running.sessions.stats(session)).toMatchObject({ queued: 0 })
    },
    WAIT,
  )

  it(
    'turns the device bundle on with --devices',
    async () => {
      const running = await startDevServer(dir, {
        port: 0,
        previewEntry: PREVIEW_ENTRY,
        devtoolsDir: tmp,
        devices: true,
        log: line => lines.push(line),
      })
      server = running
      expect(running.deviceBundles.current()?.id).toBe('1')
    },
    WAIT,
  )

  it(
    'gives a waiting long-poll the reload instruction after an edit, and fetching then yields that build',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      const poll = request(
        running.port,
        `/__wear/device/commands?token=${running.deviceToken}&session=${session}&wait=20`,
      )
      edit(APP.replace("'world'", "'there'"))
      const answer = await poll
      expect(JSON.parse(answer.body)).toEqual([{ channel: 'reload', bundle: '2' }])
      const bundle = await request(running.port, bundleUrl(running, session))
      expect(bundle.headers[BUNDLE_ID_HEADER.toLowerCase()]).toBe('2')
      expect(bundle.body).toContain('there')
      expect(lines.some(line => /device build 2 .*reload sent to 1 session$/.test(line))).toBe(true)
    },
    WAIT,
  )

  it(
    'answers one poll with commands and the instruction in the order they were queued',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      running.sessions.sendCommand(session, { type: 'before' })
      edit(APP.replace("'world'", "'there'"))
      await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
      running.sessions.sendCommand(session, { type: 'after' })
      const answer = await request(
        running.port,
        `/__wear/device/commands?token=${running.deviceToken}&session=${session}&wait=0`,
      )
      expect(JSON.parse(answer.body)).toEqual([
        { type: 'before' },
        { channel: 'reload', bundle: '2' },
        { type: 'after' },
      ])
    },
    WAIT,
  )

  describe('an app built from another native project', () => {
    const firstPoll = async (running: DevServer, session: string): Promise<unknown> =>
      JSON.parse(
        (
          await request(
            running.port,
            `/__wear/device/commands?token=${running.deviceToken}&session=${session}&wait=0`,
          )
        ).body,
      )
    const afterEdit = async (): Promise<DevServer> => {
      const running = await start()
      edit(APP.replace("'world'", "'there'"))
      await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
      return running
    }
    const reported = (running: DevServer, session: string): unknown[] => {
      const events: unknown[] = []
      running.sessions.subscribeEvents(session, event => events.push(event))?.()
      return events
    }
    const refusal = (session: string) => ({
      type: 'error',
      context: 'reload',
      name: 'ShellMismatch',
      message: shellMismatchMessage(session, 'wearos'),
    })

    it(
      'keeps its script when its hello carries another fingerprint: one error event, one printed line',
      async () => {
        const running = await afterEdit()
        const session = await helloAs(running, 'other', undefined, '0123456789abcdef')
        expect(await firstPoll(running, session)).toEqual([])
        expect(running.sessions.stats(session)).toMatchObject({ queued: 0, instructions: 0 })
        expect(reported(running, session)).toEqual([expect.objectContaining(refusal(session))])
        expect(lines).toContain(shellMismatchMessage(session, 'wearos'))
        expect(shellMismatchMessage(session, 'wearos')).toBe(
          `The app on ${session} was built from an older native project than this one ` +
            '(wear.config.json, a plugin or the CLI changed since). ' +
            'Run "wear run wearos" to rebuild and install it; the running script was left as it is.',
        )
        expect(lines.join('\n')).not.toContain('reload to build 2 queued')
      },
      WAIT,
    )

    it(
      'keeps its script when its hello carries no fingerprint',
      async () => {
        const running = await afterEdit()
        const session = await helloAs(running, 'none', undefined, null)
        expect(running.sessions.shell(session)).toBeUndefined()
        expect(await firstPoll(running, session)).toEqual([])
        expect(reported(running, session)).toEqual([expect.objectContaining(refusal(session))])
      },
      WAIT,
    )

    it(
      'is left out of the reload after an edit, while an app with the project fingerprint gets it',
      async () => {
        const running = await start()
        const other = await helloAs(running, 'other', undefined, '0123456789abcdef')
        const current = await helloAs(running, 'current')
        edit(APP.replace("'world'", "'there'"))
        await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
        await until(() => lines.some(line => line.startsWith('device build 2')), 'the report')
        expect(await firstPoll(running, other)).toEqual([])
        expect(await firstPoll(running, current)).toEqual([{ channel: 'reload', bundle: '2' }])
        expect(lines.some(line => /device build 2 .*reload sent to 1 session$/.test(line))).toBe(
          true,
        )
        expect(lines.filter(line => line === shellMismatchMessage(other, 'wearos'))).toHaveLength(1)
      },
      WAIT,
    )

    it(
      'counts a changed configuration at once: the next reload is refused to an app built before it',
      async () => {
        const running = await start()
        const session = await helloAs(running, 'device-1')
        const config = JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8'))
        fs.writeFileSync(
          path.join(dir, 'wear.config.json'),
          JSON.stringify({ ...config, network: { allow: ['api.example.com'] } }),
        )
        expect(projectShellFingerprint(dir, 'wearos')).not.toBe(running.sessions.shell(session))
        edit(APP.replace("'world'", "'there'"))
        await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
        await until(() => lines.some(line => line.startsWith('device build 2')), 'the report')
        expect(await firstPoll(running, session)).toEqual([])
        expect(lines.some(line => /^device build 2 .*: no reload sent$/.test(line))).toBe(true)
      },
      WAIT,
    )
  })

  describe('an app that connects with an older script', () => {
    const firstPoll = async (running: DevServer, session: string): Promise<unknown> =>
      JSON.parse(
        (
          await request(
            running.port,
            `/__wear/device/commands?token=${running.deviceToken}&session=${session}&wait=0`,
          )
        ).body,
      )
    const afterEdit = async (): Promise<DevServer> => {
      const running = await start()
      edit(APP.replace("'world'", "'there'"))
      await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
      return running
    }
    const reload2 = [{ channel: 'reload', bundle: '2' }]

    it(
      'is told to reload on its first poll when its hello names no build',
      async () => {
        const running = await afterEdit()
        const session = await helloAs(running, 'late')
        expect(await firstPoll(running, session)).toEqual(reload2)
        expect(
          lines.some(line =>
            /connected with its built-in script; reload to build 2 queued/.test(line),
          ),
        ).toBe(true)
      },
      WAIT,
    )

    it(
      'is told to reload when its hello names an older build',
      async () => {
        const running = await afterEdit()
        const session = await helloAs(running, 'older', '1')
        expect(await firstPoll(running, session)).toEqual(reload2)
        expect(
          lines.some(line => /connected with build 1; reload to build 2 queued/.test(line)),
        ).toBe(true)
      },
      WAIT,
    )

    it(
      'is not told anything when its hello names the current build',
      async () => {
        const running = await afterEdit()
        const session = await helloAs(running, 'current', '2')
        expect(await firstPoll(running, session)).toEqual([])
      },
      WAIT,
    )

    it(
      'is not told anything while only the first build exists',
      async () => {
        const running = await start()
        const session = await helloAs(running, 'early')
        expect(await firstPoll(running, session)).toEqual([])
      },
      WAIT,
    )

    it(
      'is treated as having no build when its hello names an invalid one',
      async () => {
        const running = await afterEdit()
        const session = await helloAs(running, 'invalid', '../etc/passwd')
        expect(await firstPoll(running, session)).toEqual(reload2)
      },
      WAIT,
    )

    it(
      'never gets a second reload next to one that was already queued',
      async () => {
        const running = await start()
        const session = await helloAs(running, 'device-1')
        edit(APP.replace("'world'", "'there'"))
        await until(() => running.sessions.stats(session)?.queued === 1, 'the queued reload')
        // Says hello again (a restart) still on the built-in script: one reload, not two.
        await helloAs(running, 'device-1')
        expect(await firstPoll(running, session)).toEqual(reload2)
        // After loading build 2 the app says so, and nothing is queued for it.
        await helloAs(running, 'device-1', '2')
        expect(await firstPoll(running, session)).toEqual([])
      },
      WAIT,
    )

    it(
      'does not keep a queued reload for the build the app reports it runs',
      async () => {
        const running = await start()
        const session = await helloAs(running, 'device-1')
        edit(APP.replace("'world'", "'there'"))
        await until(() => running.sessions.stats(session)?.queued === 1, 'the queued reload')
        await helloAs(running, 'device-1', '2')
        expect(await firstPoll(running, session)).toEqual([])
      },
      WAIT,
    )
  })

  it(
    'turns a burst of saves into one queued reload for the last build',
    async () => {
      const running = await start()
      const session = await helloAs(running)
      for (const word of ['one', 'two', 'three']) {
        edit(APP.replace("'world'", `'${word}'`))
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      await until(
        () => running.deviceBundles.current()?.code.includes('three') === true,
        'the last build',
      )
      await new Promise(resolve => setTimeout(resolve, 500))
      const queued = await request(
        running.port,
        `/__wear/device/commands?token=${running.deviceToken}&session=${session}&wait=0`,
      )
      const items = JSON.parse(queued.body) as { channel?: string; bundle?: string }[]
      expect(items).toHaveLength(1)
      expect(items[0]).toEqual({ channel: 'reload', bundle: running.deviceBundles.current()?.id })
      // A later save is a build of its own.
      expect(Number(running.deviceBundles.current()?.id)).toBeLessThanOrEqual(3 + 1)
    },
    WAIT,
  )
})

// ---------------------------------------------------------------------------
// `wear sync` is unchanged

describe('wear sync and the exposed device bundling', () => {
  it('writes into the platform exactly what buildDeviceBundle returns, for dev and for release', () => {
    const dir = makeProject()
    try {
      addPlatform(dir, 'wearos')
      addPlatform(dir, 'watchos')
      for (const dev of [true, false]) {
        for (const name of ['wearos', 'watchos'] as const) {
          // The form each shell loads: neither is lowered by default (QuickJS).
          const text = buildDeviceBundle(dir, { dev, form: 'stage1' })
          const definition = getPlatformDefinition(name)
          const results = syncProject(dir, name, { dev })
          const written = fs.readFileSync(
            path.join(dir, 'platforms', name, definition.appAssetDir, 'app.js'),
            'utf8',
          )
          expect(written).toBe(text)
          expect(results[0].bundleBytes).toBe(Buffer.byteLength(text))
        }
      }
      expect(buildDeviceBundle(dir, { dev: true })).not.toBe(buildDeviceBundle(dir, { dev: false }))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('writes nothing and needs no platform', () => {
    const dir = makeProject()
    try {
      expect(buildDeviceBundle(dir, { dev: true })).toContain('function Greeter(')
      expect(fs.existsSync(path.join(dir, 'platforms'))).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// The console transport

class FakeConsole implements StreamHandle {
  lineListeners: ((line: string) => void)[] = []
  exitListeners: ((exit: StreamExit) => void)[] = []
  backlog: string[] = []
  killed = false
  onLine(listener: (line: string) => void): void {
    this.lineListeners.push(listener)
    for (const line of this.backlog.splice(0)) {
      listener(line)
    }
  }
  onExit(listener: (exit: StreamExit) => void): void {
    this.exitListeners.push(listener)
  }
  kill(): void {
    this.killed = true
  }
  say(line: string): void {
    if (this.lineListeners.length === 0) {
      this.backlog.push(line)
    }
    this.lineListeners.forEach(listener => listener(line))
  }
}

const WATCHES = JSON.stringify({
  result: {
    devices: [
      {
        identifier: 'DEVICE-ID',
        connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
        deviceProperties: {
          name: 'Test Watch',
          developerModeStatus: 'enabled',
          osVersionNumber: '11.0',
        },
        hardwareProperties: { platform: 'watchOS', reality: 'physical', udid: 'UDID-1' },
      },
    ],
  },
})

describe('the console transport reloads a physical watch', () => {
  let dir: string
  let tmp: string
  let lines: string[]
  let consoles: FakeConsole[]
  let copies: { destination: string; content: string }[]
  let events: string[]
  let failBundleCopy: boolean
  let gate: Promise<void> | undefined
  let builds: ((build: DeviceBuild) => void)[]
  let current: DeviceBuild | undefined
  let session: DevTargetSession | undefined
  let shell: string
  let refusals: (string | undefined)[]
  const registry = createSessionRegistry()

  const stubServer = (): DevServer => ({
    url: 'http://127.0.0.1:1/',
    deviceToken: 'token',
    sessions: registry,
    deviceBundles: {
      current: () => current,
      subscribe: listener => {
        builds.push(listener)
        return () => {
          builds.splice(builds.indexOf(listener), 1)
        }
      },
    },
    // The server's own check is covered with a running server above; here the
    // proxy must pass on the ready line's fingerprint and obey the answer.
    refuseReload: (_sessionId, reported) => {
      refusals.push(reported)
      return reported !== shell
    },
    port: 1,
    close: async () => undefined,
  })
  const emit = (id: string): DeviceBuild => {
    const build = { id, code: `/* build ${id} */`, bytes: 18 }
    current = build
    builds.forEach(listener => listener(build))
    return build
  }

  const deps = (): DevTargetDeps => ({
    runner: async () => ({ code: 0 }),
    checker: () => true,
    hostPlatform: 'darwin',
    capture: async (command, args) => {
      if (args.includes('list')) {
        return { code: 0, stdout: WATCHES }
      }
      if (args.includes('copy')) {
        const destination = args[args.indexOf('--destination') + 1]
        const source = args[args.indexOf('--source') + 1]
        events.push(`copy ${destination}`)
        copies.push({ destination, content: fs.readFileSync(source, 'utf8') })
        if (destination.includes('/bundle/')) {
          await gate
          if (failBundleCopy) {
            return { code: 1, stdout: '' }
          }
        }
      }
      if (args.includes('notification')) {
        events.push('notification')
      }
      return { code: 0, stdout: '' }
    },
    freeDiskGb: () => 100,
    spawnStream: () => {
      const console = new FakeConsole()
      consoles.push(console)
      return console
    },
    startServer: async () => stubServer(),
    sync: () => [{ platform: 'watchos', bundleBytes: 1, refreshed: [] }],
    newClientId: () => 'client-1',
    log: line => lines.push(line),
    tmpDir: tmp,
  })

  const startWatch = async (): Promise<FakeConsole> => {
    session = await startDevTarget(dir, { target: 'watchos', device: 'Test' }, deps())
    return consoles[0]
  }
  const commandFiles = (): string[] =>
    copies.filter(copy => copy.destination.includes('/commands/')).map(copy => copy.content)

  beforeEach(() => {
    dir = makeProject()
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-reload-tmp-'))
    addPlatform(dir, 'watchos')
    const ctx = platformContext(dir, getPlatformDefinition('watchos'))
    fs.writeFileSync(
      path.join(dir, 'wear.config.json'),
      JSON.stringify({ ...ctx.config, watchos: { teamId: 'ABCDE12345' } }),
    )
    shell = projectShellFingerprint(dir, 'watchos')
    refusals = []
    lines = []
    consoles = []
    copies = []
    events = []
    builds = []
    current = { id: '1', code: '/* build 1 */', bytes: 13 }
    failBundleCopy = false
    gate = undefined
    session = undefined
  })
  afterEach(async () => {
    await session?.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('copies the bundle into the data container, then sends the instruction as a command file', async () => {
    const watch = await startWatch()
    watch.say(`@@wear-devtools-ready client-1 ${shell}`)
    emit('2')
    await until(() => commandFiles().length === 1, 'the command file')
    expect(copies[0]).toEqual({
      destination: 'Documents/wear-dev/bundle/2.js',
      content: '/* build 2 */',
    })
    expect(JSON.parse(commandFiles()[0])).toEqual([{ channel: 'reload', bundle: '2' }])
    // The bundle first, the instruction after it.
    expect(events.filter(event => event.startsWith('copy'))).toEqual([
      'copy Documents/wear-dev/bundle/2.js',
      expect.stringMatching(/^copy Documents\/wear-dev\/commands\/\d+\.json$/),
    ])
    const line = lines.find(item => item.startsWith('device build 2'))
    expect(line).toContain('takes effect when the app is active')
  })

  it('sends no instruction when the copy fails, and says so', async () => {
    const watch = await startWatch()
    watch.say(`@@wear-devtools-ready client-1 ${shell}`)
    failBundleCopy = true
    emit('2')
    await until(
      () => lines.some(line => line.includes('could not copy device build 2')),
      'the report',
    )
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(commandFiles()).toEqual([])
    expect(lines.join('\n')).toContain('"devicectl device copy to" failed with exit code 1')
  })

  it('never sends the instruction of an older build after a newer one', async () => {
    const watch = await startWatch()
    watch.say(`@@wear-devtools-ready client-1 ${shell}`)
    let release: () => void = () => undefined
    gate = new Promise(resolve => {
      release = resolve
    })
    emit('2')
    await until(() => copies.length === 1, 'the copy of build 2')
    emit('3')
    release()
    await until(() => commandFiles().length >= 1, 'a command file')
    await new Promise(resolve => setTimeout(resolve, 200))
    const instructions = commandFiles().flatMap(
      text => JSON.parse(text) as { channel: string; bundle: string }[],
    )
    expect(instructions).toEqual([{ channel: 'reload', bundle: '3' }])
    expect(
      copies.filter(copy => copy.destination.includes('/bundle/')).map(copy => copy.destination),
    ).toEqual(['Documents/wear-dev/bundle/2.js', 'Documents/wear-dev/bundle/3.js'])
  })

  it('waits for the app to be ready before copying anything', async () => {
    const watch = await startWatch()
    emit('2')
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(copies).toEqual([])
    watch.say(`@@wear-devtools-ready client-1 ${shell}`)
    await until(() => commandFiles().length === 1, 'the command file')
    expect(copies[0].destination).toBe('Documents/wear-dev/bundle/2.js')
  })

  it('pushes the newest build at the first ready line of a relaunched process, not at a re-hello', async () => {
    const started = await startWatch()
    started.say(`@@wear-devtools-ready client-1 ${shell}`)
    await new Promise(resolve => setTimeout(resolve, 100))
    // Only build 1 exists: nothing to push.
    expect(copies).toEqual([])
    emit('2')
    await until(() => commandFiles().length === 1, 'the command file for build 2')
    const before = copies.length
    // A script restart prints the ready line again: no push.
    started.say(`@@wear-devtools-ready client-1 ${shell}`)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(copies).toHaveLength(before)
    // A relaunch starts a process on the built-in bundle: the newest build follows its first ready line.
    await session?.relaunch()
    const relaunched = consoles[1]
    relaunched.say(`@@wear-devtools-ready client-1 ${shell}`)
    await until(() => commandFiles().length === 2, 'the command file after the relaunch')
    expect(copies.slice(before).map(copy => copy.destination)).toEqual([
      'Documents/wear-dev/bundle/2.js',
      expect.stringMatching(/commands\/\d+\.json$/),
    ])
    expect(JSON.parse(commandFiles()[1])).toEqual([{ channel: 'reload', bundle: '2' }])
  })

  it('pushes nothing at the first ready line of a relaunch when only the first build exists', async () => {
    const started = await startWatch()
    started.say(`@@wear-devtools-ready client-1 ${shell}`)
    await session?.relaunch()
    consoles[1].say(`@@wear-devtools-ready client-1 ${shell}`)
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(copies).toEqual([])
  })

  it('copies nothing and sends nothing to an app whose ready line has another fingerprint or none', async () => {
    for (const ready of [
      '@@wear-devtools-ready client-1',
      '@@wear-devtools-ready client-1 0123456789abcdef',
    ]) {
      const watch = await startWatch()
      watch.say(ready)
      emit('2')
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(copies).toEqual([])
      expect(commandFiles()).toEqual([])
      await session?.close()
      session = undefined
      consoles = []
    }
    expect(refusals).toEqual([undefined, '0123456789abcdef'])
  })

  it('reads the fingerprint from the second field of the ready line', () => {
    expect(parseConsoleLine('@@wear-devtools-ready client-1 0123456789abcdef')).toEqual({
      kind: 'ready',
      clientId: 'client-1',
      shell: '0123456789abcdef',
    })
    expect(parseConsoleLine('@@wear-devtools-ready client-1')).toEqual({
      kind: 'ready',
      clientId: 'client-1',
    })
    expect(parseConsoleLine('@@wear-devtools-ready client-1 not-a-fingerprint')).toEqual({
      kind: 'ready',
      clientId: 'client-1',
    })
  })

  it('treats a second ready line as a hello again: the buffer is cleared and the session kept', async () => {
    const watch = await startWatch()
    watch.say(`@@wear-devtools-ready client-1 ${shell}`)
    const id = registry.list().find(item => item.platform === 'watchos')?.id as string
    watch.say('@@wear-devtools [{"type":"log","at":1,"level":"info","message":"old"}]')
    expect(registry.stats(id)?.buffered).toBe(1)
    const ended = vi.fn()
    registry.subscribeEvents(id, () => undefined, { onEnd: ended })
    watch.say(`@@wear-devtools-ready client-1 ${shell}`)
    expect(registry.stats(id)?.buffered).toBe(0)
    expect(registry.list().find(item => item.id === id)).toBeDefined()
    expect(ended).toHaveBeenCalledTimes(1)
    watch.say('@@wear-devtools [{"type":"log","at":2,"level":"info","message":"new"}]')
    expect(registry.stats(id)?.buffered).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// The generated shells

describe('the generated shells: reload exists in debug code only', () => {
  let dir: string
  beforeAll(() => {
    dir = makeProject()
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  const files = (name: 'watchos' | 'wearos'): { path: string; content: string }[] => {
    const definition = getPlatformDefinition(name)
    return definition
      .generate(platformContext(dir, definition))
      .map(file => ({ path: file.path, content: file.content.toString() }))
  }

  const RELOAD =
    /restartScript|scriptRestarting|resetForReload|showReloadFailure|fetchBundle|loadBundleFile|WearBundleDownload|maxBundleBytes|wearDevBundle|wearIsBundleId|WearDevFailures|wear-dev\/bundle|device\/bundle|"reload"/

  it('keeps the Swift restart path, the instruction handling and the bundle loading inside #if DEBUG', () => {
    let occurrences = 0
    for (const file of files('watchos').filter(item => item.path.endsWith('.swift'))) {
      const stack: boolean[] = []
      file.content.split('\n').forEach((line, index) => {
        const trimmed = line.trim()
        if (/^#if\b/.test(trimmed)) {
          stack.push(trimmed === '#if DEBUG')
        } else if (/^#(else|elseif)\b/.test(trimmed)) {
          stack[stack.length - 1] = false
        } else if (/^#endif\b/.test(trimmed)) {
          stack.pop()
        } else if (RELOAD.test(line) && !trimmed.startsWith('//')) {
          occurrences++
          if (!stack.some(Boolean)) {
            throw new Error(`${file.path}:${index + 1} is reload code outside #if DEBUG: ${line}`)
          }
        }
      })
    }
    expect(occurrences).toBeGreaterThan(15)
  })

  it('limits the Swift bundle to 8 MB, accepts only safe ids and reads only the two sources', () => {
    const channel = files('watchos').find(item => item.path === 'Sources/WearDevChannel.swift')
    const text = channel?.content ?? ''
    expect(text).toContain('static let maxBundleBytes = 8388608')
    expect(text).toContain('guard let id = item["bundle"] as? String, wearIsBundleId(id) else {')
    expect(text).toContain('size <= WearDevChannel.maxBundleBytes')
    expect(text).toContain('wearDevBundleSource(data, limit: WearDevChannel.maxBundleBytes)')
    expect(text).toContain(
      'switch wearDevBundleAnswer(status: status, header: header, data: data, expected: id) {',
    )
    expect(text).toContain('WearBundleDownload(limit: WearDevChannel.maxBundleBytes)')
    expect(text).toContain('wear-dev/bundle')
    // The rules themselves (WearPolicy.swift) run in the unit tests and on the Mac host.
    const policy = files('watchos').find(item => item.path === 'Sources/WearPolicy.swift')
    expect(policy?.content).toContain('guard header == expected else { return .otherBuild }')
    expect(policy?.content).toContain('guard data.count <= limit else { return nil }')
    // The only places that call into the runtime with a script.
    const callers = text.match(/runtime\?\.restartScript/g) ?? []
    expect(callers).toHaveLength(1)
    const runtime = files('watchos').find(item => item.path === 'Sources/WearRuntime.swift')
    expect(runtime?.content.match(/func restartScript/g)).toHaveLength(1)
  })

  it('guards timers, fetches, plugin answers and renders with the script generation', () => {
    const runtime =
      files('watchos').find(item => item.path === 'Sources/WearRuntime.swift')?.content ?? ''
    expect(runtime).toContain('self.generation == generation')
    expect(runtime).toMatch(
      /"__wearFetchDone", \[\.number\(Double\(id\)\), \.number\(Double\(status\)\), \.string\(body\), \.string\(error\)\],\s+generation: generation\)/,
    )
    expect(runtime).toContain(
      'callGlobal("__wearNativeResponse", wearResponseArgs(callbackId: callbackId, result: result), generation: generation)',
    )
    expect(runtime).toContain(
      'self?.respond(callbackId: callbackId, result: result, generation: generation)',
    )
    expect(runtime).toContain('generation != self.generation')
    expect(runtime).toContain('for work in timers.values { work.cancel() }')
    expect(runtime).toContain('wear_engine_free(old)')
    expect(runtime).toContain('wear_engine_new()')
  })

  it('puts the Kotlin restart, the instruction parsing and the bundle route in the debug source set only', () => {
    const all = files('wearos').filter(item => /\.kt$/.test(item.path))
    const debug = all.find(
      item => item.path === 'app/src/debug/java/wearjs/shell/WearDevChannel.kt',
    )
    const release = all.find(
      item => item.path === 'app/src/release/java/wearjs/shell/WearDevChannel.kt',
    )
    expect(debug?.content).toContain('internal fun WearRuntime.restartScript')
    expect(debug?.content).toContain('object DevItems')
    expect(debug?.content).toContain('const val BUNDLE = "/__wear/device/bundle"')
    expect(debug?.content).toContain('const val MAX_BUNDLE_BYTES = 8388608')
    expect(debug?.content).toContain('response.header(DevProtocol.BUNDLE_ID_HEADER) != bundle')
    // A new global scope for the new script, from the engine of the project.
    expect(debug?.content).toContain('        newScope()\n')
    expect(debug?.content).not.toContain('Rhino')
    expect(debug?.content).toContain('timers.clear()')
    // The release stand-in has no bundle loading, no restart and no reload handling.
    expect(release?.content ?? '').not.toMatch(/reload|bundle|restart|HttpURLConnection|URL\(/i)
    for (const file of all) {
      if (file.path.includes('/debug/') || file.path.includes('testDebug')) {
        continue
      }
      expect(`${file.path}\n${file.content}`).not.toMatch(
        /restartScript|DevItems|onReload|device\/bundle|wear-dev|X-Wear-Bundle|"reload"/,
      )
    }
  })

  it('guards every reply of the old Kotlin script with the generation', () => {
    const runtime =
      files('wearos').find(item => item.path.endsWith('/WearRuntime.kt'))?.content ?? ''
    expect(runtime).toContain('@Volatile internal var generation = 0')
    expect(runtime).toContain('if (owner != generation) return')
    expect(runtime).toMatch(
      /callGlobal\(\s+"__wearFetchDone",\s+listOf\(WearArg\.Num\(id\.toDouble\(\)\), WearArg\.Num\(status\.toDouble\(\)\), WearArg\.Str\(body\), WearArg\.Str\(errorMessage\)\),\s+owner,\s+\)/,
    )
    expect(runtime).toContain(
      'handler(method, argsJson) { result -> respond(callbackId, result, owner) }',
    )
    expect(runtime).toContain(
      'callGlobal("__wearNativeResponse", wearResponseArgs(callbackId, result), owner)',
    )
    expect(runtime).toMatch(
      /current = \{ renderer == generation \},\s+apply = \{\s+model\.update\(payload\)/,
    )
  })

  it('sends the loaded build in the hello from debug code only', () => {
    const swift =
      files('watchos').find(item => item.path === 'Sources/WearDevChannel.swift')?.content ?? ''
    expect(swift).toContain('if let bundle = loadedBundle { hello["bundle"] = bundle }')
    expect(swift).toContain('loadedBundle = build')
    for (const file of files('watchos').filter(item => item.path.endsWith('.swift'))) {
      if (file.path !== 'Sources/WearDevChannel.swift') {
        expect(file.content).not.toContain('loadedBundle')
      }
    }
    const kotlin = files('wearos')
      .filter(item => item.path.endsWith('.kt'))
      .filter(item => item.content.includes('loadedBundle'))
      .map(item => item.path)
    expect(kotlin).toEqual(['app/src/debug/java/wearjs/shell/WearDevChannel.kt'])
    const debug =
      files('wearos').find(
        item => item.path === 'app/src/debug/java/wearjs/shell/WearDevChannel.kt',
      )?.content ?? ''
    expect(debug).toContain('if (bundle != null) body.put("bundle", bundle)')
  })

  it('keeps a bundle file that is newer than the one it loaded', () => {
    const swift =
      files('watchos').find(item => item.path === 'Sources/WearDevChannel.swift')?.content ?? ''
    expect(swift).toContain('otherDate <= loadedDate')
    expect(swift).toContain('attributes[.modificationDate]')
    expect(swift).not.toContain('where other != name {\n      try? manager.removeItem')
  })

  it('has JVM tests that parse an answer mixing instructions and commands', () => {
    const test =
      files('wearos').find(item => item.path.endsWith('WearDevChannelTest.kt'))?.content ?? ''
    expect(test).toContain('fun splitsAnAnswerIntoCommandsAndInstructionsInOrder')
    expect(test).toContain(
      '{"type":"a"},{"channel":"reload","bundle":"3"},{"type":"b"},{"type":"c"}',
    )
    expect(test).toContain('DevItem.Reload("3")')
    expect(test).toContain('fun keepsInstructionsAwayFromJavaScriptAndLoadsTheNamedBuild')
    expect(test).toContain('fun doesNotLoadABundleThatIsNotTheBuildTheInstructionNames')
    expect(test).toContain('fun aDevelopmentBuildLoadsAtMostEightMegabytes')
  })
})
