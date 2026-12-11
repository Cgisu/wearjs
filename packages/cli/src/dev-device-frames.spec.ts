import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { buildSync, transformSync } from 'esbuild'
import * as ts from 'typescript'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { addPlatform } from './commands/add'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import {
  createDeviceFrameResolver,
  describePosition,
  firstDeviceProjectFrame,
  isDeviceScriptName,
  parseDeviceStackPositions,
} from './commands/dev-frames'
import { initProject } from './commands/init'
import {
  BUNDLE_ID_LINES,
  buildDeviceBundle,
  buildDeviceBundleDetailed,
  bundleDefine,
  devCapabilities,
  readBundleId,
  syncProject,
} from './commands/sync'
import { classLowering, WEAR_LOWERING_HELPERS } from './lowering'
import { installWorkspacePlugins } from '../test/workspace-plugins'

// Nothing here needs a package's `dist`: the preview page is built from the sources.
const PREVIEW_ENTRY = stagePreviewEntry()
const WAIT = 30000

// What the two engines print for the same script (see the probes recorded in
// the developer-tools guide): QuickJS, with columns, as the watchOS shell
// runs it, and Rhino, lines only, as the Wear OS shell runs it.
const QUICKJS_STACK = [
  '    at f (app.js:10:20)',
  '    at helper (app.js:12:3)',
  '    at inner (app.js:4:7)',
  '    at run (app.js:3:5)',
  '    at trap (app.js:16:14)',
  '    at <eval> (app.js:22:5)',
  '',
].join('\n')
const QUICKJS_NATIVE_STACK = [
  '    at <anonymous> (app.js:2:62)',
  '    at <anonymous> (app.js:2:25)',
  '    at map (native)',
  '    at <eval> (app.js:2:10)',
  '',
].join('\n')
const RHINO_STACK = [
  '\tat app.js:10',
  '\tat app.js:12 (helper)',
  '\tat app.js:4 (inner)',
  '\tat app.js:3',
  '\tat app.js:16 (trap)',
  '\tat app.js:22',
  '',
].join('\n')

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

const until = async (condition: () => boolean, what: string, ms = 15000): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (condition()) {
      return
    }
    await wait(10)
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** The 1-based position of the first occurrence of `token` in `text`. */
const positionOf = (text: string, token: string): { line: number; column: number } => {
  const lines = text.split('\n')
  const line = lines.findIndex(item => item.includes(token))
  if (line < 0) {
    throw new Error(`"${token}" is not in the text`)
  }
  return { line: line + 1, column: lines[line].indexOf(token) + 1 }
}

const APP_SOURCE = [
  "import { compute } from './util.js'",
  "import { libraryFunction } from 'fakelib'",
  'globalThis.run = function () {',
  '  const MARK_APP_CALL = compute(2)',
  '  return libraryFunction(MARK_APP_CALL)',
  '}',
  '',
].join('\n')
const UTIL_SOURCE = [
  '// util',
  'export function compute(value = 1) {',
  '  const { MARK_UTIL_DOUBLE } = { MARK_UTIL_DOUBLE: value * 2 }',
  '  return MARK_UTIL_DOUBLE',
  '}',
  '',
].join('\n')
const LIBRARY_SOURCE = [
  'exports.libraryFunction = function (value) {',
  '  const MARK_LIBRARY_BODY = value + 1',
  '  return MARK_LIBRARY_BODY',
  '}',
  '',
].join('\n')

const makeApp = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-device-frames-')))
  initProject({ projectDir: dir, appName: 'Device Frames', appId: 'com.example.deviceframes' })
  installWorkspacePlugins(dir)
  fs.writeFileSync(path.join(dir, 'app/app.js'), APP_SOURCE)
  fs.writeFileSync(path.join(dir, 'app/util.js'), UTIL_SOURCE)
  fs.mkdirSync(path.join(dir, 'node_modules/fakelib'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'node_modules/fakelib/package.json'),
    JSON.stringify({ name: 'fakelib', version: '1.0.0', main: 'index.js' }),
  )
  fs.writeFileSync(path.join(dir, 'node_modules/fakelib/index.js'), LIBRARY_SOURCE)
  return dir
}

describe('the device bundle with its maps', () => {
  let dir: string
  beforeAll(() => {
    dir = makeApp()
  })
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  // The pipeline as it was before the maps existed, with the class transform
  // of the lowering and its helpers: the text of a bundle must not change.
  const legacy = (dev: boolean): string => {
    const bundle = buildSync({
      entryPoints: [path.join(dir, 'app/app.js')],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'neutral',
      target: 'es2017',
      mainFields: ['module', 'main'],
      define: bundleDefine(dev),
      banner: { js: WEAR_LOWERING_HELPERS },
      absWorkingDir: dir,
      logLevel: 'silent',
    })
    const lowered = ts.transpileModule(bundle.outputFiles[0].text, {
      fileName: 'app.js',
      compilerOptions: {
        allowJs: true,
        target: ts.ScriptTarget.ES5,
        module: ts.ModuleKind.None,
        downlevelIteration: true,
      },
      transformers: { before: [classLowering([])] },
    }).outputText
    return dev ? lowered : transformSync(lowered, { minify: true, target: 'es5' }).code
  }

  it('declares the project capabilities to a development bundle only', () => {
    const capabilities = devCapabilities(dir)
    expect(capabilities).toMatchObject({ haptics: true, storage: true, health: false })
    expect(bundleDefine(false, capabilities)).toEqual({ __WEAR_DEV__: 'false' })
    const define = bundleDefine(true, capabilities)
    expect(JSON.parse(JSON.parse(define.__WEAR_CAPABILITIES__))).toEqual(capabilities)
    expect(devCapabilities(path.join(dir, 'no-project-here'))).toBeUndefined()
  })

  it('keeps the text of a release bundle exactly as before and gives it no id and no maps', () => {
    const release = buildDeviceBundleDetailed(dir)
    expect(release.code).toBe(legacy(false))
    expect(release.contentId).toBeUndefined()
    expect(release.maps).toBeUndefined()
    expect(release.code).not.toContain('__WEAR_BUNDLE_ID__')
    expect(readBundleId(release.code)).toBeUndefined()
    expect(buildDeviceBundle(dir)).toBe(release.code)
  })

  it('keeps the text of a development bundle after its first line, which declares the id', () => {
    const dev = buildDeviceBundleDetailed(dir, { dev: true })
    expect(dev.contentId).toMatch(/^[0-9a-f]{16}$/)
    const [first, ...rest] = dev.code.split('\n')
    expect(first).toBe(`var __WEAR_BUNDLE_ID__ = "${dev.contentId}";`)
    expect(rest.join('\n')).toBe(legacy(true))
    expect(BUNDLE_ID_LINES).toBe(1)
    expect(readBundleId(dev.code)).toBe(dev.contentId)
    expect(dev.code).not.toContain('sourceMappingURL')
    expect(JSON.parse(dev.maps?.bundle ?? '{}')).toMatchObject({ version: 3 })
    expect(JSON.parse(dev.maps?.lowering ?? '{}')).toMatchObject({ version: 3 })
  })

  it('declares the id as a variable the script can read', () => {
    const dev = buildDeviceBundleDetailed(dir, { dev: true })
    const context: Record<string, unknown> = {}
    vm.runInNewContext(`${dev.code}\nthis.seen = __WEAR_BUNDLE_ID__`, context)
    expect(context.seen).toBe(dev.contentId)
  })

  it('gives the same id to the same source, and another to a source whose lines moved', () => {
    const again = buildDeviceBundleDetailed(dir, { dev: true })
    expect(buildDeviceBundleDetailed(dir, { dev: true }).contentId).toBe(again.contentId)
    const original = fs.readFileSync(path.join(dir, 'app/util.js'), 'utf8')
    try {
      // The same output text from a source that is one line longer.
      fs.writeFileSync(path.join(dir, 'app/util.js'), `\n${original}`)
      const moved = buildDeviceBundleDetailed(dir, { dev: true })
      expect(moved.code.split('\n').slice(1).join('\n')).toBe(
        again.code.split('\n').slice(1).join('\n'),
      )
      expect(moved.contentId).not.toBe(again.contentId)
    } finally {
      fs.writeFileSync(path.join(dir, 'app/util.js'), original)
    }
  })

  it('writes the same text with `wear sync --dev` as the server builds, and nothing new with a release sync', () => {
    // The lowered script is the one of a Rhino shell.
    const configFile = path.join(dir, 'wear.config.json')
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    fs.writeFileSync(configFile, JSON.stringify({ ...config, wearos: { engine: 'rhino' } }))
    addPlatform(dir, 'wearos')
    const written = path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js')
    syncProject(dir, 'wearos', { dev: true })
    const text = fs.readFileSync(written, 'utf8')
    const built = buildDeviceBundleDetailed(dir, { dev: true })
    expect(text).toBe(built.code)
    expect(readBundleId(text)).toBe(built.contentId)
    syncProject(dir, 'wearos')
    expect(fs.readFileSync(written, 'utf8')).toBe(legacy(false))
  })

  describe('resolving a position of the bundle', () => {
    let code: string
    let resolver: ReturnType<typeof createDeviceFrameResolver>
    beforeAll(() => {
      const built = buildDeviceBundleDetailed(dir, { dev: true })
      code = built.code
      resolver = createDeviceFrameResolver({ code, maps: built.maps! }, dir)
    })

    it('reads a line and a column through both maps to the file, line and column of the source', () => {
      const util = positionOf(code, 'MARK_UTIL_DOUBLE')
      const app = positionOf(code, 'MARK_APP_CALL')
      expect(
        resolver.resolve([
          { file: 'app.js', ...util },
          { file: 'app/app.js', ...app },
        ]),
      ).toEqual([
        expect.objectContaining({ file: 'app/util.js', line: 3, column: 11, inProject: true }),
        expect.objectContaining({ file: 'app/app.js', line: 4, column: 9, inProject: true }),
      ])
    })

    it('answers a line without a column with the line of the first mapping on that line and no column', () => {
      const util = positionOf(code, 'MARK_UTIL_DOUBLE')
      const app = positionOf(code, 'MARK_APP_CALL')
      const answers = resolver.resolve([
        { file: 'app.js', line: util.line },
        { file: 'app.js', line: app.line },
      ])
      expect(answers).toEqual([
        expect.objectContaining({ file: 'app/util.js', line: 3, inProject: true }),
        expect.objectContaining({ file: 'app/app.js', line: 4, inProject: true }),
      ])
      for (const answer of answers) {
        expect(answer).not.toHaveProperty('column')
      }
    })

    it('names a position inside a package by its package path and marks it as not in the project', () => {
      const library = positionOf(code, 'MARK_LIBRARY_BODY')
      expect(
        resolver.resolve([
          { file: 'app.js', ...library },
          { file: 'app.js', line: library.line },
        ]),
      ).toEqual([
        expect.objectContaining({ file: 'fakelib/index.js', line: 2, inProject: false }),
        expect.objectContaining({ file: 'fakelib/index.js', line: 2, inProject: false }),
      ])
    })

    it('lists the project files the bundle was made from and none of the packages', () => {
      expect(Array.from(resolver.projectFiles()).sort()).toEqual(['app/app.js', 'app/util.js'])
    })

    it('answers null for a script it does not run, the id line and positions outside the text', () => {
      const util = positionOf(code, 'MARK_UTIL_DOUBLE')
      const lines = code.split('\n')
      const answers = resolver.resolve([
        { file: 'devchannel.js', ...util },
        { file: '<eval>', ...util },
        { file: 'app/other.js', ...util },
        { file: 'app.js', line: 1, column: 1 },
        { file: 'app.js', line: 1 },
        { file: 'app.js', line: lines.length + 4, column: 1 },
        { file: 'app.js', line: util.line, column: lines[util.line - 1].length + 2 },
        { file: 'app.js', line: 0, column: 1 },
        { file: 'app.js', line: 1.5, column: 1 },
        { file: 'app.js', line: util.line, column: 0 },
        { file: 'app.js', line: util.line, column: 'x' },
        { file: 7, line: util.line },
        null,
        'app.js:1',
      ])
      expect(answers.every(answer => answer === null)).toBe(true)
      expect(isDeviceScriptName('app.js')).toBe(true)
      expect(isDeviceScriptName('app/app.js')).toBe(true)
      expect(isDeviceScriptName('/app.js')).toBe(false)
    })

    it('reads a stack a real engine printed for the running bundle', () => {
      const failing = [
        'globalThis.explode = function () {',
        '  throw new Error("boom MARK_THROW")',
        '}',
        '',
      ].join('\n')
      fs.writeFileSync(path.join(dir, 'app/util.js'), `${UTIL_SOURCE}${failing}`)
      try {
        const built = buildDeviceBundleDetailed(dir, { dev: true })
        const context: Record<string, unknown> = {}
        // `vm` names the script as the shells do and counts lines from the bundle's first.
        vm.runInNewContext(built.code, context, { filename: 'app/app.js' })
        let stack = ''
        try {
          ;(context.explode as () => void)()
        } catch (error) {
          stack = (error as Error).stack ?? ''
        }
        const device = createDeviceFrameResolver({ code: built.code, maps: built.maps! }, dir)
        const frame = firstDeviceProjectFrame(stack, device)
        expect(frame).toMatchObject({ file: 'app/util.js', line: 7, inProject: true })
        expect(describePosition(frame!)).toMatch(/^app\/util\.js:7:\d+$/)
      } finally {
        fs.writeFileSync(path.join(dir, 'app/util.js'), UTIL_SOURCE)
      }
    })
  })
})

describe('the stacks of the two engines', () => {
  it('reads the positions of a QuickJS stack, with columns', () => {
    expect(parseDeviceStackPositions(QUICKJS_STACK)).toEqual([
      { file: 'app.js', line: 10, column: 20 },
      { file: 'app.js', line: 12, column: 3 },
      { file: 'app.js', line: 4, column: 7 },
      { file: 'app.js', line: 3, column: 5 },
      { file: 'app.js', line: 16, column: 14 },
      { file: 'app.js', line: 22, column: 5 },
    ])
  })

  it('skips the native frames of a QuickJS stack and keeps anonymous ones', () => {
    expect(parseDeviceStackPositions(QUICKJS_NATIVE_STACK)).toEqual([
      { file: 'app.js', line: 2, column: 62 },
      { file: 'app.js', line: 2, column: 25 },
      { file: 'app.js', line: 2, column: 10 },
    ])
  })

  it('reads the positions of a Rhino stack, with lines only and the name after the position', () => {
    expect(parseDeviceStackPositions(RHINO_STACK)).toEqual([
      { file: 'app.js', line: 10 },
      { file: 'app.js', line: 12 },
      { file: 'app.js', line: 4 },
      { file: 'app.js', line: 3 },
      { file: 'app.js', line: 16 },
      { file: 'app.js', line: 22 },
    ])
  })

  it('reads the asset path Wear OS uses for the built-in script and ignores text without a position', () => {
    expect(
      parseDeviceStackPositions('Error: x\n\tat app/app.js:7\n\tat devchannel.js:3 (poll)\nnoise'),
    ).toEqual([
      { file: 'app/app.js', line: 7 },
      { file: 'devchannel.js', line: 3 },
    ])
  })
})

// ---------------------------------------------------------------------------
// The dev server with scripted device sessions

interface Answer {
  status: number
  body: string
}

const request = (
  server: DevServer,
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: server.port,
        path: pathname,
        method: init.method ?? 'GET',
        headers: init.headers,
        agent: false,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk as Buffer))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        )
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })

const SERVER_APP = [
  'function explode(value) {',
  '  const MARK_BOOM = value * 2',
  '  return MARK_BOOM',
  '}',
  'globalThis.result = explode(3)',
  '',
].join('\n')

describe('device frames on the dev server', () => {
  let dir: string
  let tools: string
  let lines: string[]
  let server: DevServer | undefined
  let token = ''

  const write = (source: string): void => fs.writeFileSync(path.join(dir, 'app/app.js'), source)
  const start = async (options: Partial<Parameters<typeof startDevServer>[1]> = {}) => {
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: tools,
      deviceBundle: true,
      deviceBundleDelayMs: 100,
      log: line => lines.push(line),
      ...options,
    })
    token = /events\?token=([0-9a-f]+)/.exec((await request(server, '/')).body)?.[1] ?? ''
    return server
  }
  const origin = (running: DevServer): Record<string, string> => ({
    Origin: `http://127.0.0.1:${running.port}`,
  })
  const device = (
    running: DevServer,
    route: string,
    query: Record<string, string>,
    init: { method?: string; body?: unknown } = {},
  ): Promise<Answer> =>
    request(
      running,
      `/__wear/device/${route}?${new URLSearchParams({ token: running.deviceToken, ...query })}`,
      {
        method: init.method ?? 'POST',
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      },
    )
  /** A scripted app: says hello over HTTP, then reports which script it runs. */
  const connect = async (
    running: DevServer,
    script: string | undefined,
    clientId = 'scripted',
    name = 'Scripted watch',
  ): Promise<string> => {
    const answer = await device(
      running,
      'hello',
      {},
      {
        body: { clientId, platform: 'wearos', name, protocolVersion: 1 },
      },
    )
    const session = (JSON.parse(answer.body) as { sessionId: string }).sessionId
    await report(running, session, [
      {
        type: 'hello',
        at: Date.now(),
        platform: 'wearos',
        protocolVersion: 1,
        schemaVersion: 1,
        ...(script === undefined ? {} : { bundleId: script }),
      },
    ])
    return session
  }
  const report = (running: DevServer, session: string, events: unknown[]): Promise<Answer> =>
    device(running, 'events', { session }, { body: events })
  const resolve = async (
    running: DevServer,
    body: Record<string, unknown>,
    headers: Record<string, string> = origin(running),
    query = `token=${token}`,
  ) => {
    const answer = await request(running, `/__wear/resolve?${query}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    let frames: unknown[] | undefined
    try {
      frames = (JSON.parse(answer.body) as { frames?: unknown[] }).frames
    } catch {
      // A refusal is plain text.
    }
    return { status: answer.status, frames, body: answer.body }
  }
  const currentBuild = (running: DevServer) => {
    const build = running.deviceBundles.current()!
    return { ...build, marker: positionOf(build.code, 'MARK_BOOM') }
  }

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-device-server-')))
    initProject({ projectDir: dir, appName: 'Device Server', appId: 'com.example.deviceserver' })
    write(SERVER_APP)
    tools = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-device-tools-'))
    fs.writeFileSync(path.join(tools, 'devtools.js'), 'globalThis.WearDevtools = {}\n')
    fs.writeFileSync(path.join(tools, 'devtools.css'), '\n')
    lines = []
    server = undefined
  })
  afterEach(async () => {
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(tools, { recursive: true, force: true })
  })

  describe('the resolve route', () => {
    it(
      'maps the positions of the script the session reported, with and without a column',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        expect(build.contentId).toBe(readBundleId(build.code))
        const session = await connect(running, build.contentId)
        const answer = await resolve(running, {
          session,
          script: build.contentId,
          frames: [
            { file: 'app.js', line: build.marker.line, column: build.marker.column },
            { file: 'app/app.js', line: build.marker.line },
            { file: 'devchannel.js', line: build.marker.line },
          ],
        })
        expect(answer.status).toBe(200)
        expect(answer.frames).toEqual([
          { file: 'app/app.js', line: 2, column: 9, inProject: true },
          { file: 'app/app.js', line: 2, inProject: true },
          null,
        ])
        expect(answer.body).not.toContain(os.tmpdir())
      },
      WAIT,
    )

    it(
      'keeps the checks of the other routes: token, origin, host, body, limits and session',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const session = await connect(running, build.contentId)
        const body = { session, frames: [{ file: 'app.js', line: build.marker.line }] }
        expect((await resolve(running, body, origin(running), 'token=wrong')).status).toBe(403)
        expect((await resolve(running, body, {})).status).toBe(403)
        expect((await resolve(running, body, { Origin: 'http://evil.example' })).status).toBe(403)
        const foreignHost = await request(running, `/__wear/resolve?token=${token}`, {
          method: 'POST',
          headers: { ...origin(running), Host: 'evil.example' },
          body: JSON.stringify(body),
        })
        expect(foreignHost.status).toBe(403)
        const tooMany = await resolve(running, {
          session,
          frames: Array.from({ length: 101 }, () => ({ file: 'app.js', line: 2 })),
        })
        expect(tooMany.status).toBe(400)
        const notArray = await resolve(running, { session, frames: 'x' })
        expect(notArray.status).toBe(400)
        const malformed = await request(running, `/__wear/resolve?token=${token}`, {
          method: 'POST',
          headers: origin(running),
          body: '{',
        })
        expect(malformed.status).toBe(400)
        const unknown = await resolve(running, { ...body, session: 'nobody' })
        expect(unknown.status).toBe(404)
        const notAString = await resolve(running, { ...body, session: 7 })
        expect(notAString.status).toBe(404)
        const huge = await request(running, `/__wear/resolve?token=${token}`, {
          method: 'POST',
          headers: origin(running),
          body: JSON.stringify({ session, frames: [], pad: 'x'.repeat(70 * 1024) }),
        })
        expect(huge.status).toBe(413)
        const ok = await resolve(running, body)
        expect(ok.status).toBe(200)
        expect(ok.frames).toEqual([expect.objectContaining({ file: 'app/app.js', line: 2 })])
      },
      WAIT,
    )

    it(
      'answers null for every frame while the session has not reported its script, or an unknown one',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const frames = [{ file: 'app.js', line: build.marker.line, column: build.marker.column }]
        const silent = await connect(running, undefined, 'silent')
        expect((await resolve(running, { session: silent, frames })).frames).toEqual([null])
        const stranger = await connect(running, '0123456789abcdef', 'stranger')
        expect((await resolve(running, { session: stranger, frames })).frames).toEqual([null])
      },
      WAIT,
    )

    it(
      'does not use the browser build id of the page for a device frame',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const session = await connect(running, build.contentId)
        const answer = await resolve(running, {
          build: 'nonsense',
          session,
          frames: [{ file: 'app.js', line: build.marker.line }],
        })
        expect(answer.frames).toEqual([expect.objectContaining({ file: 'app/app.js', line: 2 })])
      },
      WAIT,
    )
  })

  describe('which build a position is read through', () => {
    it(
      'resolves nothing for an app built from older source than the server has',
      async () => {
        // The app runs a script built from the source as it was.
        const older = buildDeviceBundleDetailed(dir, { dev: true })
        const olderMarker = positionOf(older.code, 'MARK_BOOM')
        write(SERVER_APP.replace('value * 2', 'value * 3'))
        const running = await start()
        const build = currentBuild(running)
        expect(build.contentId).not.toBe(older.contentId)
        const session = await connect(running, older.contentId)
        const stale = await resolve(running, {
          session,
          frames: [{ file: 'app.js', line: olderMarker.line, column: olderMarker.column }],
        })
        expect(stale.frames).toEqual([null])
        // The same position is real for the newer build; it was not offered for the older app.
        const fresh = await connect(running, build.contentId, 'fresh')
        const found = await resolve(running, {
          session: fresh,
          frames: [{ file: 'app.js', line: olderMarker.line, column: olderMarker.column }],
        })
        expect(found.frames?.[0]).not.toBeNull()
        // And its error line carries no position.
        await report(running, session, [
          {
            type: 'error',
            at: Date.now(),
            context: 'handler',
            name: 'Error',
            message: 'late',
            stack: `    at f (app.js:${olderMarker.line}:${olderMarker.column})`,
          },
        ])
        await until(() => lines.some(line => line.includes('late')), 'the error line')
        expect(lines.filter(line => line.includes('late'))).toEqual([
          '[Scripted watch:error] Error: late',
        ])
      },
      WAIT,
    )

    it(
      'reads an app that reloaded to build 1 through build 1 while the server is at build 2',
      async () => {
        const running = await start()
        const first = currentBuild(running)
        write(`// a comment line that moves the lines\n${SERVER_APP}`)
        await until(() => running.deviceBundles.current()?.id === '2', 'device build 2')
        const second = currentBuild(running)
        expect(second.contentId).not.toBe(first.contentId)
        expect(second.marker.line).toBe(first.marker.line)
        const lagging = await connect(running, first.contentId, 'lagging')
        const current = await connect(running, second.contentId, 'current')
        const ask = (session: string, extra: Record<string, unknown> = {}) =>
          resolve(running, {
            session,
            ...extra,
            frames: [{ file: 'app.js', line: first.marker.line, column: first.marker.column }],
          })
        // Build 1 has the marker on line 2 of the file; build 2 has it on line 3.
        expect((await ask(lagging)).frames).toEqual([expect.objectContaining({ line: 2 })])
        expect((await ask(current)).frames).toEqual([expect.objectContaining({ line: 3 })])
        // A page that asks about the script it saw is answered only while the session still runs it.
        expect((await ask(lagging, { script: first.contentId })).frames).toEqual([
          expect.objectContaining({ line: 2 }),
        ])
        expect((await ask(current, { script: first.contentId })).frames).toEqual([null])
        // The same for the error line in the terminal.
        const stack = `    at f (app.js:${first.marker.line}:${first.marker.column})`
        await report(running, lagging, [
          { type: 'error', at: Date.now(), context: 'c', name: 'Error', message: 'old', stack },
        ])
        await report(running, current, [
          { type: 'error', at: Date.now(), context: 'c', name: 'Error', message: 'new', stack },
        ])
        await until(() => lines.some(line => line.includes(': new')), 'both error lines')
        expect(lines).toContain(
          '[lagging:error] Error: old (app/app.js:2:9)'.replace('lagging', 'Scripted watch'),
        )
        expect(lines.some(line => line.endsWith(': new (app/app.js:3:9)'))).toBe(true)
      },
      WAIT,
    )

    it(
      'resolves a script after a restart of the server only when the new server has built that script',
      async () => {
        const first = await start()
        const before = currentBuild(first)
        await first.close()
        server = undefined
        // Restart on the same source: the app keeps running the script of the first server.
        const same = await start()
        const rebuilt = currentBuild(same)
        expect(rebuilt.contentId).toBe(before.contentId)
        const session = await connect(same, before.contentId)
        const frames = [{ file: 'app.js', line: before.marker.line, column: before.marker.column }]
        expect((await resolve(same, { session, frames })).frames).toEqual([
          expect.objectContaining({ file: 'app/app.js', line: 2 }),
        ])
        await same.close()
        server = undefined
        // Restart after the source changed: the running script is unknown to the new server.
        write(`// edited while the app ran\n${SERVER_APP}`)
        const changed = await start()
        expect(currentBuild(changed).contentId).not.toBe(before.contentId)
        const again = await connect(changed, before.contentId)
        expect((await resolve(changed, { session: again, frames })).frames).toEqual([null])
      },
      WAIT,
    )

    it(
      'forgets the script of a session when the app connects again, until it reports one',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const frames = [{ file: 'app.js', line: build.marker.line }]
        const session = await connect(running, build.contentId)
        expect((await resolve(running, { session, frames })).frames?.[0]).not.toBeNull()
        // A relaunch: hello over HTTP, the app's own hello event not yet posted.
        await device(
          running,
          'hello',
          {},
          {
            body: { clientId: 'scripted', platform: 'wearos', protocolVersion: 1 },
          },
        )
        expect(running.sessions.script(session)).toBeUndefined()
        expect((await resolve(running, { session, frames })).frames).toEqual([null])
      },
      WAIT,
    )

    it(
      'keeps the maps of the last few builds only',
      async () => {
        const running = await start()
        const first = currentBuild(running)
        const session = await connect(running, first.contentId)
        const frames = [{ file: 'app.js', line: first.marker.line }]
        for (let count = 2; count <= 10; count++) {
          write(`${'// edit\n'.repeat(count)}${SERVER_APP}`)
          await until(() => running.deviceBundles.current()?.id === String(count), `build ${count}`)
        }
        // Build 1 was dropped after nine builds; its script is no longer read.
        expect((await resolve(running, { session, frames })).frames).toEqual([null])
        const recent = await connect(running, running.deviceBundles.current()!.contentId, 'recent')
        expect((await resolve(running, { session: recent, frames })).frames?.[0]).not.toBeNull()
      },
      WAIT * 2,
    )
  })

  describe('the open route', () => {
    it(
      'opens a project file that a kept device build was made from, and nothing else',
      async () => {
        const opened: string[] = []
        const running = await start({
          editor: 'code',
          editorHost: {
            env: {},
            onPath: () => false,
            now: () => Date.now(),
            spawn: ((command: string, args: string[]) => {
              opened.push(args.join(' '))
              return { on: () => undefined, unref: () => undefined }
            }) as never,
          },
        })
        await connect(running, currentBuild(running).contentId)
        const open = (file: string) =>
          request(running, `/__wear/open?token=${token}`, {
            method: 'POST',
            headers: origin(running),
            body: JSON.stringify({ file, line: 2 }),
          })
        // The file leaves the current build, but an older kept build still has it.
        write("globalThis.result = 'moved'\n")
        fs.writeFileSync(path.join(dir, 'app/other.js'), 'export {}\n')
        expect((await open('app/app.js')).status).toBe(204)
        expect(opened.length).toBe(1)
        expect((await open('app/other.js')).status).toBe(404)
        expect((await open('../outside.js')).status).toBe(404)
      },
      WAIT,
    )
  })

  describe('the terminal line of a device error', () => {
    const error = (message: string, stack?: string, extra: Record<string, unknown> = {}) => ({
      type: 'error',
      at: Date.now(),
      context: 'handler on screen "home"',
      name: 'TypeError',
      message,
      ...(stack === undefined ? {} : { stack }),
      ...extra,
    })

    it(
      'names the first frame in the developer source, with a column when the engine gave one',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const session = await connect(running, build.contentId)
        const quick = [
          '    at <anonymous> (native-ish)',
          `    at f (app.js:${build.marker.line}:${build.marker.column})`,
          '    at <eval> (app.js:9999:1)',
        ].join('\n')
        await report(running, session, [error('quick', quick)])
        const rhino = `\tat app/app.js:${build.marker.line} (explode)\n\tat app/app.js:1`
        await report(running, session, [error('rhino', rhino)])
        await until(() => lines.some(line => line.includes('rhino')), 'both lines')
        expect(lines).toContain('[Scripted watch:error] TypeError: quick (app/app.js:2:9)')
        expect(lines).toContain('[Scripted watch:error] TypeError: rhino (app/app.js:2)')
      },
      WAIT,
    )

    it(
      'prints no position when the error has no stack, or the stack does not resolve',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const session = await connect(running, build.contentId)
        await report(running, session, [
          error('plain'),
          error('foreign', '    at g (devchannel.js:3:4)'),
          error('beyond', '    at g (app.js:5000:4)'),
        ])
        await until(() => lines.some(line => line.includes('beyond')), 'the lines')
        const printed = lines.filter(line => line.includes(':error]'))
        expect(printed).toEqual([
          '[Scripted watch:error] TypeError: plain',
          '[Scripted watch:error] TypeError: foreign',
          '[Scripted watch:error] TypeError: beyond',
        ])
      },
      WAIT,
    )

    it(
      'names the device by its session id when it has no name and strips control characters',
      async () => {
        const running = await start()
        const session = await connect(running, currentBuild(running).contentId, 'anon', '')
        await report(running, session, [error('bad \u001b[31mred\u001b[0m')])
        await until(() => lines.some(line => line.includes('bad')), 'the line')
        expect(lines.find(line => line.includes('bad'))).toBe(
          `[${session}:error] TypeError: bad [31mred[0m`,
        )
      },
      WAIT,
    )

    it(
      'does not print an identical error again within the repeat window, and does after it',
      async () => {
        const running = await start({ deviceErrorRepeatMs: 150 })
        const build = currentBuild(running)
        const session = await connect(running, build.contentId)
        const stack = `    at f (app.js:${build.marker.line}:${build.marker.column})`
        const count = (): number => lines.filter(line => line.includes('again')).length
        for (let i = 0; i < 5; i++) {
          await report(running, session, [error('again', stack)])
        }
        await report(running, session, [error('another one', stack)])
        await until(() => lines.some(line => line.includes('another one')), 'the other line')
        expect(count()).toBe(1)
        await wait(200)
        await report(running, session, [error('again', stack)])
        await until(() => count() === 2, 'the repeat after the window')
      },
      WAIT,
    )

    it(
      'uses the script an error names itself over the one the session reported before',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const session = await connect(running, '0123456789abcdef')
        const stack = `    at f (app.js:${build.marker.line}:${build.marker.column})`
        await report(running, session, [
          error('named', stack, { bundleId: build.contentId }),
          error('unnamed', stack),
        ])
        await until(() => lines.some(line => line.includes('unnamed')), 'both lines')
        expect(lines).toContain('[Scripted watch:error] TypeError: named (app/app.js:2:9)')
        expect(lines).toContain('[Scripted watch:error] TypeError: unnamed')
      },
      WAIT,
    )

    it(
      'also covers the sessions a console client speaks for, which push events through the registry',
      async () => {
        const running = await start()
        const build = currentBuild(running)
        const { id } = running.sessions.hello({
          clientId: 'console-1',
          transport: 'console',
          platform: 'watchos',
          name: 'Console watch',
          protocolVersion: 1,
        })
        running.sessions.pushEvents(id, [
          {
            type: 'hello',
            at: 1,
            platform: 'watchos',
            protocolVersion: 1,
            schemaVersion: 1,
            bundleId: build.contentId,
          },
          error(
            'from the console',
            `    at f (app.js:${build.marker.line}:${build.marker.column})`,
          ),
        ])
        expect(lines).toContain(
          '[Console watch:error] TypeError: from the console (app/app.js:2:9)',
        )
      },
      WAIT,
    )
  })
})
