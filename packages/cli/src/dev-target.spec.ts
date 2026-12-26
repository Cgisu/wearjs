import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { addPlatform, platformContext } from './commands/add'
import { createConsoleParser, parseConsoleLine, startDevTarget } from './commands/dev-target'
import type { DevTargetDeps, DevTargetSession } from './commands/dev-target'
import type { TargetState } from './commands/dev-run'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import { projectShellFingerprint } from './commands/dev-fingerprint'
import { initProject } from './commands/init'
import { readBundleId, syncProject } from './commands/sync'
import { loadConfig, writeConfig } from './config'
import { createLineSplitter, spawnStream } from './exec'
import type { StreamExit, StreamHandle } from './exec'
import { getPlatformDefinition } from './platforms'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { devChannelScript } from './platforms/watchos-devchannel'

const PREVIEW_ENTRY = stagePreviewEntry()
const WAIT = 20000

// ---------------------------------------------------------------------------
// Pure parts

describe('createLineSplitter', () => {
  const feed = (chunks: (string | Buffer)[], max?: number): string[] => {
    const splitter = createLineSplitter(max)
    return [...chunks.flatMap(chunk => splitter.push(chunk)), ...splitter.flush()]
  }

  it('splits on LF and CR LF and keeps a final unterminated line', () => {
    expect(feed(['a\nb\r\nc'])).toEqual(['a', 'b', 'c'])
    expect(feed(['a\n\nb\n'])).toEqual(['a', '', 'b'])
  })

  it('gives the same lines for every way of cutting the input', () => {
    const text = 'one\r\ntwo\nthree ✓ é 🙂\r\n\r\nlast'
    const expected = ['one', 'two', 'three ✓ é 🙂', '', 'last']
    const bytes = Buffer.from(text)
    for (let cut = 0; cut <= bytes.length; cut++) {
      expect(feed([bytes.subarray(0, cut), bytes.subarray(cut)])).toEqual(expected)
    }
    expect(feed(Array.from(bytes, byte => Buffer.from([byte])))).toEqual(expected)
  })

  it('does not split a CR LF pair apart', () => {
    expect(feed(['a\r', '\nb'])).toEqual(['a', 'b'])
  })

  it('cuts a line at the limit and drops the rest of it', () => {
    expect(feed(['x'.repeat(50), 'y'.repeat(50), '\nnext\n'], 10)).toEqual(['x'.repeat(10), 'next'])
    expect(feed(['z'.repeat(30)], 10)).toEqual(['z'.repeat(10)])
  })
})

describe('console messages', () => {
  it('classifies channel lines and app output', () => {
    expect(parseConsoleLine('@@wear-devtools [{"type":"log","at":1}]')).toEqual({
      kind: 'events',
      events: [{ type: 'log', at: 1 }],
    })
    expect(parseConsoleLine('@@wear-devtools-ready client-1')).toEqual({
      kind: 'ready',
      clientId: 'client-1',
    })
    expect(parseConsoleLine('[wear js] hello')).toEqual({ kind: 'log', text: '[wear js] hello' })
    expect(parseConsoleLine('x\u001b[31mred\u0000')).toEqual({ kind: 'log', text: 'x[31mred' })
  })

  it('flags malformed channel lines', () => {
    expect(parseConsoleLine('@@wear-devtools [{"type"')).toMatchObject({ kind: 'malformed' })
    expect(parseConsoleLine('@@wear-devtools {"type":"log"}')).toMatchObject({
      kind: 'malformed',
    })
    expect(parseConsoleLine('@@wear-devtools-ready ')).toMatchObject({ kind: 'malformed' })
  })

  it('turns an arbitrarily chunked stream into messages', () => {
    const parser = createConsoleParser()
    const text =
      'launching\r\n@@wear-devtools-ready c1\n@@wear-devtools [{"type":"log","at":2,"message":"é"}]\nbye'
    const bytes = Buffer.from(text)
    const messages = [
      ...parser.push(bytes.subarray(0, 40)),
      ...parser.push(bytes.subarray(40, 83)),
      ...parser.push(bytes.subarray(83)),
      ...parser.flush(),
    ]
    expect(messages).toEqual([
      { kind: 'log', text: 'launching' },
      { kind: 'ready', clientId: 'c1' },
      { kind: 'events', events: [{ type: 'log', at: 2, message: 'é' }] },
      { kind: 'log', text: 'bye' },
    ])
  })

  it('parses a very long channel line', () => {
    const message = 'm'.repeat(200_000)
    const line = `@@wear-devtools [{"type":"log","at":1,"message":"${message}"}]`
    const parser = createConsoleParser()
    const out = [
      ...parser.push(`${line.slice(0, 77_777)}`),
      ...parser.push(`${line.slice(77_777)}\n`),
    ]
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'events' })
  })
})

describe('spawnStream', () => {
  const run = (script: string): Promise<{ lines: string[]; exit: StreamExit }> =>
    new Promise(resolve => {
      const handle = spawnStream(process.execPath, ['-e', script])
      const lines: string[] = []
      handle.onLine(line => lines.push(line))
      handle.onExit(exit => resolve({ lines, exit }))
    })

  it('streams stdout and stderr lines and reports the exit code', async () => {
    const { lines, exit } = await run(
      'process.stdout.write("a\\r\\nb"); process.stdout.write("c\\n"); process.stderr.write("e\\n"); process.exitCode = 3',
    )
    expect(lines.sort()).toEqual(['abc'.replace('abc', 'a'), 'bc', 'e'].sort())
    expect(exit).toEqual({ code: 3 })
  })

  it('delivers lines that arrived before the first listener', async () => {
    const handle = spawnStream(process.execPath, ['-e', 'console.log("early")'])
    await new Promise(resolve => setTimeout(resolve, 400))
    const lines: string[] = []
    handle.onLine(line => lines.push(line))
    expect(lines).toEqual(['early'])
    const exit = await new Promise<StreamExit>(resolve => handle.onExit(resolve))
    expect(exit.code).toBe(0)
  })

  it('reports a command that cannot start and ends a long process on kill', async () => {
    const missing = spawnStream('wear-no-such-command-xyz', [])
    const failed = await new Promise<StreamExit>(resolve => missing.onExit(resolve))
    expect(failed.error).toBeDefined()

    const sleeper = spawnStream(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    sleeper.kill()
    const ended = await new Promise<StreamExit>(resolve => sleeper.onExit(resolve))
    expect(ended.code).toBeNull()
  })
})

describe('the script that connects the hook to the channel', () => {
  it('defines a transport that posts through the host', () => {
    const calls: string[][] = []
    const context: Record<string, unknown> = {
      __wearHost: (op: string, payload: string) => calls.push([op, payload]),
    }
    context.globalThis = context
    vm.createContext(context)
    vm.runInContext(makeBootstrapJs('watchos'), context)
    expect(context.__wearDevtoolsTransport).toBeUndefined()
    vm.runInContext(devChannelScript, context)
    ;(context.__wearDevtoolsTransport as { post(json: string): void }).post('[1]')
    expect(calls).toEqual([['devchannel.post', '[1]']])
  })

  it('is embedded in the Swift channel and nowhere in the shared bootstrap', () => {
    expect(makeBootstrapJs('watchos')).not.toContain('devchannel')
    expect(devChannelScript).not.toMatch(/\\|"""/)
  })
})

// ---------------------------------------------------------------------------
// The generated shell

describe('the generated watchOS shell', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-devshell-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const generated = (): { path: string; content: string }[] => {
    const definition = getPlatformDefinition('watchos')
    return definition
      .generate(platformContext(dir, definition))
      .filter(file => file.path.endsWith('.swift'))
      .map(file => ({ path: file.path, content: file.content.toString() }))
  }

  it('mentions the channel and the open request of the launch environment only between #if DEBUG and #endif', () => {
    let occurrences = 0
    let openRequest = 0
    for (const file of generated()) {
      const stack: boolean[] = []
      file.content.split('\n').forEach((line, index) => {
        const trimmed = line.trim()
        if (/^#if\b/.test(trimmed)) {
          stack.push(trimmed === '#if DEBUG')
        } else if (/^#(else|elseif)\b/.test(trimmed)) {
          stack[stack.length - 1] = false
        } else if (/^#endif\b/.test(trimmed)) {
          stack.pop()
        } else if (/devchannel|WEAR_OPEN_REQUEST/i.test(line)) {
          occurrences++
          if (line.includes('WEAR_OPEN_REQUEST')) openRequest++
          if (!stack.some(Boolean)) {
            throw new Error(`${file.path}:${index + 1} uses the channel outside #if DEBUG`)
          }
        }
      })
      expect(stack).toEqual([])
    }
    expect(occurrences).toBeGreaterThan(10)
    expect(openRequest).toBeGreaterThan(0)
  })

  it('wraps the whole channel file in one #if DEBUG', () => {
    const file = generated().find(item => item.path === 'Sources/WearDevChannel.swift')!
    // Only the generated-file marker comment may come before it.
    const code = file.content.replace(/^\/\/ Generated by wear\.js[^\n]*\n/, '')
    expect(code.startsWith('#if DEBUG\n')).toBe(true)
    expect(code.trimEnd().endsWith('#endif')).toBe(true)
    expect(code.match(/^#if /gm)).toHaveLength(1)
  })

  it('keeps a delivered command file for a grace period instead of deleting it at once', () => {
    // devicectl looks the file up again after writing it; a file that is
    // already gone turns a delivered command into a failed copy on the Mac.
    const channel = generated().find(file => file.path.endsWith('WearDevChannel.swift'))
    expect(channel).toBeDefined()
    const swift = channel?.content ?? ''
    const drain = swift.slice(swift.indexOf('private func drainCommands()'))
    expect(drain).toContain('deliveredCommands[name] = Date()')
    expect(drain).toContain('.filter { $0.hasSuffix(".json") && deliveredCommands[$0] == nil }')
    expect(drain).toContain('now.timeIntervalSince(readAt) >= WearDevChannel.commandFileGrace')
    expect(drain).not.toMatch(
      /receive\(String\(decoding: data, as: UTF8\.self\)\)\s+try\? manager\.removeItem/,
    )
    expect(swift).toContain('private static let commandFileGrace: TimeInterval = 3')
  })

  it('adds no entitlements or network-related Info.plist keys', () => {
    const definition = getPlatformDefinition('watchos')
    const files = definition.generate(platformContext(dir, definition))
    const yml = files.find(file => file.path === 'project.yml')!.content.toString()
    // Release builds carry no exception: only the Debug plist, derived from
    // Info.plist when the project is generated, allows local networking.
    expect(yml).not.toContain('NSAppTransportSecurity:')
    expect(yml).toContain(
      `  postGenCommand: "cp Info.plist Info-Debug.plist && plutil -insert NSAppTransportSecurity -json '{\\"NSAllowsLocalNetworking\\":true}' Info-Debug.plist"\n`,
    )
    expect(yml).toContain('      "INFOPLIST_FILE[config=Debug]": Info-Debug.plist\n')
    expect(files.find(file => file.path === '.gitignore')!.content.toString()).toContain(
      'Info-Debug.plist\n',
    )
    expect(yml).not.toMatch(/entitlements|NSLocalNetworkUsageDescription|NSBonjourServices/i)
    expect(files.map(file => file.path).filter(name => /entitlements/i.test(name))).toEqual([])
  })

  it('is rewritten by the first sync only: the second sync changes nothing', () => {
    addPlatform(dir, 'watchos')
    for (const dev of [true, false]) {
      syncProject(dir, 'watchos', { dev })
      expect(syncProject(dir, 'watchos', { dev })[0].refreshed).toEqual([])
    }
    const marker = JSON.parse(
      fs.readFileSync(path.join(dir, 'platforms/watchos/.wear/generated.json'), 'utf8'),
    ) as unknown
    expect(JSON.stringify(marker)).toContain('Sources/WearDevChannel.swift')
  })

  it('refreshes a project created before the channel existed', () => {
    addPlatform(dir, 'watchos')
    fs.rmSync(path.join(dir, 'platforms/watchos/Sources/WearDevChannel.swift'))
    const result = syncProject(dir, 'watchos', { dev: true })
    expect(result[0].refreshed).toContain('Sources/WearDevChannel.swift')
    expect(syncProject(dir, 'watchos', { dev: true })[0].refreshed).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// wear dev --target

interface Call {
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
}

class FakeConsole implements StreamHandle {
  lineListeners: ((line: string) => void)[] = []
  exitListeners: ((exit: StreamExit) => void)[] = []
  backlog: string[] = []
  killed = false
  exited = false
  constructor(
    readonly command: string,
    readonly args: string[],
  ) {}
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
    this.end(null)
  }
  say(line: string): void {
    if (this.lineListeners.length === 0) {
      this.backlog.push(line)
    }
    this.lineListeners.forEach(listener => listener(line))
  }
  end(code: number | null): void {
    if (!this.exited) {
      this.exited = true
      this.exitListeners.forEach(listener => listener({ code }))
    }
  }
}

const SIMULATORS = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.watchOS-11-0': [
      { udid: 'SIM-1', name: 'Apple Watch', state: 'Booted', isAvailable: true },
    ],
  },
})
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

const get = (
  port: number,
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; body: string }> =>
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
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        )
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })

/** Data messages of a tool event stream. */
const openStream = (
  port: number,
  pathname: string,
): { messages: unknown[]; waitFor(count: number): Promise<void>; close(): void } => {
  const messages: unknown[] = []
  const waiters: (() => void)[] = []
  let buffer = ''
  const req = http.get({ host: '127.0.0.1', port, path: pathname, agent: false }, res => {
    res.setEncoding('utf8')
    res.on('data', (chunk: string) => {
      buffer += chunk
      let end = buffer.indexOf('\n\n')
      while (end >= 0) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (block.startsWith('data: ')) {
          messages.push(JSON.parse(block.slice(6)))
        }
        end = buffer.indexOf('\n\n')
      }
      waiters.forEach(check => check())
    })
  })
  req.on('error', () => undefined)
  return {
    messages,
    waitFor: count =>
      new Promise(resolve => {
        const check = (): void => {
          if (messages.length >= count) {
            resolve()
          }
        }
        waiters.push(check)
        check()
      }),
    close: () => req.destroy(),
  }
}

const until = async (condition: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 400; i++) {
    if (condition()) {
      return
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}`)
}

describe('wear dev --target watchos', () => {
  let dir: string
  let tmp: string
  let lines: string[]
  let runs: Call[]
  let captures: Call[]
  let consoles: FakeConsole[]
  let copied: { name: string; content: string }[]
  let server: DevServer | undefined
  let session: DevTargetSession | undefined
  let failStep: string | undefined
  let copyExit: number
  /** How many of the next installs lose the connection to the watch. */
  let lostInstalls: number
  /** What the next installs print when `failStep` ends them. */
  let failOutput: string
  /** What the next copies to the watch print as they fail, one after another. */
  let copyErrors: string[]

  const makeDeps = (): DevTargetDeps => ({
    runner: async (command, args, options) => {
      runs.push({ command, args, cwd: options?.cwd, env: options?.env })
      if (args.includes('install') && lostInstalls > 0) {
        lostInstalls--
        return { code: 1, output: 'kAMDRemoteConnectError' }
      }
      return failStep !== undefined && args.includes(failStep)
        ? { code: 65, output: failOutput }
        : { code: 0 }
    },
    checker: () => true,
    hostPlatform: 'darwin',
    capture: async (command, args, options) => {
      captures.push({ command, args, cwd: options?.cwd })
      if (command === 'xcode-select') {
        return { code: 0, stdout: '/Applications/Xcode.app/Contents/Developer\n' }
      }
      if (args.includes('simctl')) {
        return { code: 0, stdout: SIMULATORS }
      }
      if (args.includes('list')) {
        return { code: 0, stdout: WATCHES }
      }
      const copyError = args.includes('copy') ? copyErrors.shift() : undefined
      if (copyError !== undefined) {
        expect(options?.captureErrors).toBe(true)
        return { code: 1, stdout: '', stderr: copyError }
      }
      if (args.includes('copy')) {
        const source = args[args.indexOf('--source') + 1]
        copied.push({
          name: args[args.indexOf('--destination') + 1],
          content: fs.readFileSync(source, 'utf8'),
        })
        return { code: copyExit, stdout: '' }
      }
      return { code: 0, stdout: '' }
    },
    freeDiskGb: () => 100,
    spawnStream: (command, args) => {
      const console = new FakeConsole(command, args)
      consoles.push(console)
      return console
    },
    startServer: async (projectDir, options) => {
      server = await startDevServer(projectDir, {
        ...options,
        port: 0,
        previewEntry: PREVIEW_ENTRY,
        devtoolsDir: tmp,
      })
      return server
    },
    sync: () => [{ platform: 'watchos', bundleBytes: 2048, refreshed: [] }],
    newClientId: () => 'client-1',
    log: line => lines.push(line),
    sleep: async () => undefined,
    tmpDir: tmp,
  })

  /** Dependencies whose server also keeps every state of the run that the page is told. */
  const watchStates = (): { states: TargetState[]; deps: DevTargetDeps } => {
    const states: TargetState[] = []
    const deps = makeDeps()
    const { startServer } = deps
    return {
      states,
      deps: {
        ...deps,
        startServer: async (projectDir, options) => {
          const started = await startServer!(projectDir, options)
          const { setTarget } = started
          started.setTarget = state => {
            states.push(state)
            setTarget(state)
          }
          return started
        },
      },
    }
  }

  const start = async (device?: boolean | string): Promise<DevTargetSession> => {
    session = await startDevTarget(dir, { target: 'watchos', device }, makeDeps())
    return session
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-devtarget-'))
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-devtarget-tmp-'))
    fs.writeFileSync(path.join(tmp, 'devtools.js'), 'globalThis.WearDevtools = {}\n')
    fs.writeFileSync(path.join(tmp, 'devtools.css'), '\n')
    initProject({ projectDir: dir, appName: 'Dev App', appId: 'com.example.devapp' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    addPlatform(dir, 'watchos')
    lines = []
    runs = []
    captures = []
    consoles = []
    copied = []
    server = undefined
    session = undefined
    failStep = undefined
    copyExit = 0
    lostInstalls = 0
    failOutput = ''
    copyErrors = []
  })

  afterEach(async () => {
    await session?.close()
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const withTeam = (): void => {
    writeConfig(dir, { ...loadConfig(dir), watchos: { teamId: 'ABCDE12345' } })
  }

  describe('on a simulator', () => {
    it(
      'builds a debug app and launches it with the channel in its environment',
      async () => {
        const started = await start()
        const commands = runs.map(call => [call.command, ...call.args])
        expect(commands.map(command => command.slice(0, 3).join(' '))).toEqual([
          'xcodegen generate',
          'xcodebuild -project DevApp.xcodeproj',
          'open /Applications/Xcode.app/Contents/Developer/Applications/Simulator.app',
          'xcrun simctl install',
          'xcrun simctl launch',
        ])
        expect(commands[1]).toEqual(
          expect.arrayContaining([
            '-scheme',
            'DevApp',
            '-destination',
            'platform=watchOS Simulator,id=SIM-1',
            '-configuration',
            'Debug',
          ]),
        )
        expect(commands[3]).toEqual([
          'xcrun',
          'simctl',
          'install',
          'SIM-1',
          'build/Build/Products/Debug-watchsimulator/DevApp.app',
        ])
        expect(commands[4]).toEqual([
          'xcrun',
          'simctl',
          'launch',
          '--terminate-running-process',
          'SIM-1',
          'com.example.devapp.watchkitapp',
        ])
        expect(runs[4].env).toEqual({
          SIMCTL_CHILD_WEAR_DEV_TRANSPORT: 'http',
          SIMCTL_CHILD_WEAR_DEV_SERVER: `http://127.0.0.1:${started.server.port}`,
          SIMCTL_CHILD_WEAR_DEV_TOKEN: started.server.deviceToken,
          SIMCTL_CHILD_WEAR_DEV_CLIENT: 'client-1',
        })
        expect(runs.slice(0, 4).every(call => call.env === undefined)).toBe(true)
        expect(consoles).toEqual([])
        expect(lines.some(line => line.includes('Type r then Enter to relaunch'))).toBe(true)
      },
      WAIT,
    )

    it(
      'relaunches with the same client id and without building again',
      async () => {
        const started = await start()
        const before = runs.length
        await started.relaunch()
        expect(runs).toHaveLength(before + 1)
        expect(runs[before].args).toEqual([
          'simctl',
          'launch',
          '--terminate-running-process',
          'SIM-1',
          'com.example.devapp.watchkitapp',
        ])
        expect(runs[before].env).toEqual(runs[before - 1].env)
        expect(started.clientId).toBe('client-1')
      },
      WAIT,
    )

    it(
      'serves the relay to the app it launched',
      async () => {
        const started = await start()
        const env = runs[4].env as Record<string, string>
        const token = env.SIMCTL_CHILD_WEAR_DEV_TOKEN
        const hello = await get(started.server.port, `/__wear/device/hello?token=${token}`, {
          method: 'POST',
          body: JSON.stringify({
            clientId: env.SIMCTL_CHILD_WEAR_DEV_CLIENT,
            platform: 'watchos',
            protocolVersion: 1,
          }),
        })
        expect(hello.status).toBe(200)
        expect(started.server.sessions.list()[0]).toMatchObject({ platform: 'watchos' })
      },
      WAIT,
    )
  })

  describe('on a watch', () => {
    it(
      'keeps the server when the app cannot be copied, and installs it on relaunch',
      async () => {
        withTeam()
        lostInstalls = 6
        const started = await start(true)
        const installs = (): number => runs.filter(call => call.args.includes('install')).length
        const builds = (): number => runs.filter(call => call.command === 'xcodebuild').length
        const notInstalled =
          'The app was not installed on the watch: the connection to it was lost. ' +
          'The dev server keeps running. Unlock the watch, keep its screen on, ' +
          'then type r then Enter to install it again, or Ctrl+C to stop.'
        expect(installs()).toBe(3)
        expect(consoles).toHaveLength(0)
        expect(lines.at(-1)).toBe(notInstalled)
        expect((await get(started.server.port, '/')).status).toBe(200)

        // Lost again: nothing is thrown, and it can be asked once more.
        await started.relaunch()
        expect(installs()).toBe(6)
        expect(lines.at(-1)).toBe(notInstalled)

        // Asked twice at once: one install, no build, and the app starts.
        await Promise.all([started.relaunch(), started.relaunch()])
        expect(installs()).toBe(7)
        expect(builds()).toBe(1)
        expect(consoles).toHaveLength(1)

        // From now on a relaunch only starts the app.
        await started.relaunch()
        expect(installs()).toBe(7)
        expect(consoles).toHaveLength(2)
      },
      WAIT,
    )

    it(
      'keeps the server when the install fails for another reason, and installs again on relaunch',
      async () => {
        withTeam()
        failStep = 'install'
        failOutput =
          'ERROR: Failed to install the app on the device. (com.apple.dt.CoreDeviceError error 3002 (0xBBA))\n' +
          '       The device has no space left.\n'
        const { states, deps } = watchStates()
        const started = await startDevTarget(dir, { target: 'watchos', device: true }, deps)
        session = started
        const installs = (): number => runs.filter(call => call.args.includes('install')).length
        expect(installs()).toBe(1)
        expect(lines.at(-1)).toMatch(
          /failed with exit code 65\. The app was built and is not installed on the watch\. The dev server keeps running\. Type r then Enter to install it again, or Ctrl\+C to stop\.$/,
        )
        expect(states.at(-1)).toEqual({
          run: {
            kind: 'watch',
            stage: 'install',
            state: 'stopped',
            reason: 'Failed to install the app on the device. The device has no space left.',
          },
        })
        failStep = undefined
        await started.relaunch()
        expect(installs()).toBe(2)
        expect(runs.filter(call => call.command === 'xcodebuild')).toHaveLength(1)
        expect(consoles).toHaveLength(1)
      },
      WAIT,
    )

    it(
      'sends commands again when the watch was not reached, and never when they may have arrived',
      async () => {
        withTeam()
        const started = await start(true)
        consoles[0].say('@@wear-devtools-ready client-1')
        copyErrors = [
          'ERROR: The device disconnected immediately after connecting.',
          'ERROR: Failed to allocate RSD device.',
        ]
        await postCommand(started, { type: 'back' })
        await until(() => copied.length === 1, 'the command file')
        expect(copyErrors).toEqual([])
        expect(lines.some(line => line.includes('could not send commands'))).toBe(false)

        copyErrors = ['ERROR: The connection was interrupted.', 'not reached']
        await postCommand(started, { type: 'back' })
        await until(
          () => lines.some(line => line.includes('could not send commands')),
          'the report',
        )
        expect(copyErrors).toEqual(['not reached'])
        expect(copied).toHaveLength(1)
      },
      WAIT,
    )

    it(
      'tells the page how far the app is, and starts it again from there',
      async () => {
        withTeam()
        lostInstalls = 4
        const { states, deps: watching } = watchStates()
        session = await startDevTarget(dir, { target: 'watchos', device: true }, watching)
        const running = (stage: string, retry?: number): TargetState => ({
          run: {
            kind: 'watch',
            stage: stage as 'build',
            state: 'running',
            ...(retry === undefined ? {} : { retry }),
          },
        })
        const stopped = { run: { kind: 'watch', stage: 'install', state: 'stopped' } }
        expect(states).toEqual([
          running('build'),
          running('install'),
          running('install', 1),
          running('install', 2),
          stopped,
        ])

        // The page that connects now is told; its Try again installs the app.
        const { port } = session.server
        const page = await get(port, '/')
        const config = JSON.parse(/id="wear-config">([^<]*)</.exec(page.body)![1]) as {
          session: { targetUrl: string }
        }
        const again = (action = 'relaunch', origin = `http://127.0.0.1:${port}`) =>
          get(port, config.session.targetUrl, {
            method: 'POST',
            headers: { Origin: origin, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action }),
          })
        expect((await again('erase')).status).toBe(400)
        expect((await again('relaunch', 'http://evil.example')).status).toBe(403)
        states.length = 0
        expect((await again()).status).toBe(204)
        // One at a time: the second one is refused while the first is on its way.
        expect((await again()).status).toBe(409)
        await until(() => consoles.length === 1, 'the app to be started')
        expect(states).toEqual([running('install'), running('install', 1), running('start')])

        consoles[0].say('@@wear-devtools-ready client-1')
        const id = session.server.sessions.list()[0].id
        expect(states.at(-1)).toEqual({ session: id })

        // The app ends by itself, or the watch is gone: the page is told.
        consoles[0].end(1)
        expect(states.at(-1)).toEqual({
          run: {
            kind: 'watch',
            stage: 'start',
            state: 'stopped',
            reason: 'The app on the watch ended, or the connection to the watch dropped.',
          },
          session: id,
        })
        expect((await again()).status).toBe(204)
        await until(() => consoles.length === 2, 'the app to be started again')
        consoles[1].say('@@wear-devtools-ready client-1')
        expect(states.at(-1)).toEqual({ session: id })
      },
      WAIT,
    )

    it(
      'builds for the device and streams the console with the channel variables',
      async () => {
        withTeam()
        await start('Test')
        expect(captures[0].args).toEqual(expect.arrayContaining(['devicectl', 'list', 'devices']))
        const commands = runs.map(call => [call.command, ...call.args])
        expect(commands.map(command => command.slice(0, 3).join(' '))).toEqual([
          'xcodegen generate',
          'xcodebuild -project DevApp.xcodeproj',
          'xcrun devicectl device',
        ])
        expect(commands[1]).toEqual(
          expect.arrayContaining([
            '-destination',
            'id=UDID-1',
            '-configuration',
            'Debug',
            'DEVELOPMENT_TEAM=ABCDE12345',
          ]),
        )
        expect(commands[2].slice(0, 5)).toEqual(['xcrun', 'devicectl', 'device', 'install', 'app'])
        expect(commands[2]).toContain('DEVICE-ID')

        expect(consoles).toHaveLength(1)
        expect(consoles[0].command).toBe('xcrun')
        expect(consoles[0].args).toEqual([
          'devicectl',
          'device',
          'process',
          'launch',
          '--console',
          '--terminate-existing',
          '-e',
          '{"WEAR_DEV_TRANSPORT":"console","WEAR_DEV_CLIENT":"client-1"}',
          '--device',
          'DEVICE-ID',
          'com.example.devapp.watchkitapp',
        ])
      },
      WAIT,
    )

    it(
      'turns channel lines into events of a session the tools can follow',
      async () => {
        withTeam()
        const started = await start(true)
        const [info] = started.server.sessions.list()
        expect(info).toMatchObject({
          platform: 'watchos',
          appId: 'com.example.devapp.watchkitapp',
          name: 'Test Watch',
        })
        const page = await get(started.server.port, '/')
        const token = /events\?token=([0-9a-f]+)/.exec(page.body)![1]
        const stream = openStream(
          started.server.port,
          `/__wear/sessions/events?token=${token}&session=${info.id}`,
        )
        consoles[0].say('@@wear-devtools-ready client-1')
        consoles[0].say('@@wear-devtools [{"type":"log","at":1,"level":"info","message":"hi"}]')
        consoles[0].say(
          '@@wear-devtools [{"type":"log","at":2,"level":"info","message":"two"},{"type":"log","at":3,"level":"info","message":"three"}]',
        )
        await stream.waitFor(3)
        stream.close()
        expect(stream.messages.map(event => (event as { message: string }).message)).toEqual([
          'hi',
          'two',
          'three',
        ])
      },
      WAIT,
    )

    it(
      'forwards app output with a prefix and reports a malformed channel line once',
      async () => {
        withTeam()
        await start(true)
        consoles[0].say('[wear js] hello\u001b[0m')
        consoles[0].say('@@wear-devtools [oops')
        consoles[0].say('@@wear-devtools {"not":"an array"}')
        expect(lines).toContain('[app] [wear js] hello[0m')
        expect(lines.filter(line => line.startsWith('skipped a malformed'))).toHaveLength(1)
      },
      WAIT,
    )

    const postCommand = async (started: DevTargetSession, command: unknown): Promise<number> => {
      const page = await get(started.server.port, '/')
      const token = /events\?token=([0-9a-f]+)/.exec(page.body)![1]
      const id = started.server.sessions.list()[0].id
      const response = await get(
        started.server.port,
        `/__wear/sessions/commands?token=${token}&session=${id}`,
        {
          method: 'POST',
          headers: { Origin: `http://127.0.0.1:${started.server.port}` },
          body: JSON.stringify(command),
        },
      )
      return response.status
    }

    it(
      'copies a queued command into the app container and posts a notification',
      async () => {
        withTeam()
        const started = await start(true)
        consoles[0].say('@@wear-devtools-ready client-1')
        expect(await postCommand(started, { type: 'requestSnapshot' })).toBe(204)
        await until(() => captures.some(call => call.args.includes('notification')), 'the post')
        expect(copied).toHaveLength(1)
        expect(JSON.parse(copied[0].content)).toEqual([{ type: 'requestSnapshot' }])
        expect(copied[0].name).toBe('Documents/wear-dev/commands/0000000001.json')
        const copy = captures.find(call => call.args.includes('copy'))!
        expect(copy.command).toBe('xcrun')
        expect(copy.args).toEqual([
          'devicectl',
          'device',
          'copy',
          'to',
          '--device',
          'DEVICE-ID',
          '--source',
          expect.stringMatching(/0000000001\.json$/),
          '--destination',
          'Documents/wear-dev/commands/0000000001.json',
          '--domain-type',
          'appDataContainer',
          '--domain-identifier',
          'com.example.devapp.watchkitapp',
        ])
        expect(captures[captures.length - 1].args).toEqual([
          'devicectl',
          'device',
          'notification',
          'post',
          '--device',
          'DEVICE-ID',
          '--name',
          'dev.wearjs.devtools.command',
        ])
        // The staged file is removed once it has been copied.
        expect(fs.readdirSync(tmp).filter(name => name.startsWith('wear-dev-'))).toEqual([])
      },
      WAIT,
    )

    it(
      'holds commands until the app says it is ready, then sends them in order',
      async () => {
        withTeam()
        const started = await start(true)
        expect(await postCommand(started, { type: 'requestSnapshot' })).toBe(204)
        expect(await postCommand(started, { type: 'back' })).toBe(204)
        await new Promise(resolve => setTimeout(resolve, 150))
        expect(copied).toEqual([])
        consoles[0].say('@@wear-devtools-ready client-1')
        await until(() => copied.length > 0, 'the copy')
        const all = copied.flatMap(file => JSON.parse(file.content) as { type: string }[])
        expect(all.map(command => command.type)).toEqual(['requestSnapshot', 'back'])
      },
      WAIT,
    )

    it(
      'reports a failed copy and keeps going',
      async () => {
        withTeam()
        const started = await start(true)
        consoles[0].say('@@wear-devtools-ready client-1')
        copyExit = 1
        await postCommand(started, { type: 'back' })
        await until(
          () => lines.some(line => line.includes('could not send commands')),
          'the report',
        )
        expect(lines.join('\n')).toContain('"devicectl device copy to" failed with exit code 1')
      },
      WAIT,
    )

    it(
      'reports the end of the console, keeps the server, and relaunches with the same client',
      async () => {
        withTeam()
        const started = await start(true)
        consoles[0].say('@@wear-devtools-ready client-1')
        consoles[0].end(0)
        expect(lines.some(line => line.includes('console exited with code 0'))).toBe(true)
        expect(lines.some(line => line.includes('Type r then Enter'))).toBe(true)
        expect((await get(started.server.port, '/')).status).toBe(200)

        const sessionId = started.server.sessions.list()[0].id
        const before = runs.length
        await started.relaunch()
        expect(runs).toHaveLength(before)
        expect(consoles).toHaveLength(2)
        expect(consoles[1].args).toEqual(consoles[0].args)
        expect(consoles[1].args).toContain(
          '{"WEAR_DEV_TRANSPORT":"console","WEAR_DEV_CLIENT":"client-1"}',
        )
        // The relay's hello with the same client id keeps one session.
        expect(started.server.sessions.list().map(item => item.id)).toEqual([sessionId])
      },
      WAIT,
    )

    it(
      'records the script a reload started, from record lines on the console, to .wear/recordings/',
      async () => {
        withTeam()
        const started = await startDevTarget(
          dir,
          {
            target: 'watchos',
            device: true,
            server: {
              record: { appData: false },
              recordingClock: () => new Date(2026, 11, 4, 9, 5),
            },
          },
          makeDeps(),
        )
        session = started
        // The app's shell is the one this project generates, so a reload is taken.
        const shell = projectShellFingerprint(dir, 'watchos')
        expect(lines.join('\n')).toContain('recording each script start of a device session')
        // The app runs its built-in bundle; the recording form of build 1 is
        // not that bundle, so it is copied and a reload that keeps the app's
        // snapshot follows.
        consoles[0].say(`@@wear-devtools-ready client-1 ${shell}`)
        await until(() => copied.some(file => file.name.includes('/commands/')), 'the reload')
        const script = copied.find(file => file.name.includes('/bundle/'))!.content
        const contentId = readBundleId(script)!
        expect(contentId).toMatch(/^[0-9a-f]{16}$/)
        expect(script).toContain('__wearRecorder')
        expect(JSON.parse(copied.find(file => file.name.includes('/commands/'))!.content)).toEqual([
          { channel: 'reload', bundle: '1', keepSnapshot: true },
        ])

        // The recorded script starts: its header, then its records, one in
        // two parts, and one that never arrives.
        consoles[0].say(`@@wear-devtools-ready client-1 ${shell}`)
        const header = {
          format: 1,
          platform: 'watchos',
          engine: 'quickjs',
          bundleId: contentId,
          startedAt: 5,
          zone: 0,
          seed: 7,
          restore: null,
        }
        const first = JSON.stringify({ n: 0, clock: [5], random: 1, ops: [] })
        const third = JSON.stringify({
          n: 2,
          enter: ['__wearTimerFire', 'n:1'],
          clock: [],
          random: 0,
          ops: [],
        })
        const line = (events: unknown[]): string => `@@wear-devtools ${JSON.stringify(events)}`
        consoles[0].say(
          line([
            { type: 'record', at: 1, seq: 0, text: JSON.stringify(header) },
            { type: 'log', at: 1, level: 'info', message: 'hi' },
          ]),
        )
        consoles[0].say(
          line([
            { type: 'record', at: 2, seq: 1, part: 0, of: 2, text: first.slice(0, 10) },
            { type: 'record', at: 2, seq: 1, part: 1, of: 2, text: first.slice(10) },
          ]),
        )
        consoles[0].say(line([{ type: 'record', at: 3, seq: 3, text: third }]))

        const root = path.join(dir, '.wear', 'recordings')
        const folder = path.join(root, '2026-12-04-0905-test-watch')
        const records = path.join(folder, 'records.jsonl')
        await until(
          () => fs.existsSync(records) && fs.readFileSync(records, 'utf8').split('\n').length > 3,
          'the records',
        )
        expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).toBe('*\n')
        expect(fs.readFileSync(records, 'utf8')).toBe(`${first}\n{"gap":[1,1]}\n${third}\n`)
        expect(JSON.parse(fs.readFileSync(path.join(folder, 'header.json'), 'utf8'))).toMatchObject(
          {
            ...header,
            device: 'Test Watch',
            appId: 'com.example.devapp.watchkitapp',
            appData: false,
          },
        )
        // Without app data the session's events are not written.
        expect(fs.existsSync(path.join(folder, 'events.jsonl'))).toBe(false)
        expect(fs.readFileSync(path.join(folder, 'bootstrap.js'), 'utf8')).toBe(
          makeBootstrapJs('watchos'),
        )
        // app.js: the script's lines, with the recorder's left empty.
        const app = fs.readFileSync(path.join(folder, 'app.js'), 'utf8').split('\n')
        const delivered = script.split('\n')
        expect(app).toHaveLength(delivered.length)
        expect(app[0]).toBe(delivered[0])
        expect(app[app.length - 2]).toBe(delivered[delivered.length - 2])
        expect(app.filter(text => text.includes('__wearRecorder'))).toEqual([])
        expect(JSON.parse(fs.readFileSync(path.join(folder, 'app.js.map'), 'utf8'))).toMatchObject({
          version: 3,
        })
        // The records are not events of the session.
        const id = started.server.sessions.list()[0].id
        const seen: { type: string }[] = []
        started.server.sessions.subscribeEvents(id, event => seen.push(event as { type: string }))
        expect(seen.map(event => event.type)).toEqual(['log'])
      },
      WAIT,
    )

    it(
      'ends the previous console when relaunching and everything on close',
      async () => {
        withTeam()
        const started = await start(true)
        await started.relaunch()
        expect(consoles[0].killed).toBe(true)
        await started.close()
        expect(consoles[1].killed).toBe(true)
      },
      WAIT,
    )
  })

  describe('failures', () => {
    it(
      'closes the server when the build fails and says which command failed',
      async () => {
        failStep = 'build'
        await expect(start()).rejects.toThrow(/"xcodebuild .* build" failed with exit code 65/)
        expect(server).toBeDefined()
        await expect(get(server!.port, '/')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
      },
      WAIT,
    )

    it(
      'closes the server when building fails',
      async () => {
        failStep = 'build'
        await expect(start()).rejects.toThrow(/failed with exit code 65/)
        await expect(get(server!.port, '/')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
      },
      WAIT,
    )

    it('rejects wearos without a Wear OS project before anything starts', async () => {
      await expect(startDevTarget(dir, { target: 'wearos' }, makeDeps())).rejects.toThrow(
        /platforms\/wearos not found. Run "wear add wearos"/,
      )
      expect(server).toBeUndefined()
      expect(runs).toEqual([])
    })

    it('rejects an unknown target and a missing platform project', async () => {
      await expect(startDevTarget(dir, { target: 'tizen' }, makeDeps())).rejects.toThrow(
        /Unknown target "tizen"/,
      )
      fs.rmSync(path.join(dir, 'platforms'), { recursive: true })
      await expect(startDevTarget(dir, { target: 'watchos' }, makeDeps())).rejects.toThrow(
        /platforms\/watchos not found. Run "wear add watchos"/,
      )
      expect(server).toBeUndefined()
      expect(runs).toEqual([])
    })

    it('rejects --device without a team id before building', async () => {
      await expect(
        startDevTarget(dir, { target: 'watchos', device: true }, makeDeps()),
      ).rejects.toThrow(/needs your Apple Developer team id/)
      expect(server).toBeUndefined()
      expect(runs).toEqual([])
      expect(captures).toEqual([])
    })

    it('says so when no watch is paired, before building', async () => {
      withTeam()
      const deps = makeDeps()
      deps.capture = async () => ({ code: 0, stdout: '{"result":{"devices":[]}}' })
      await expect(startDevTarget(dir, { target: 'watchos', device: true }, deps)).rejects.toThrow(
        /No Apple Watch is paired/,
      )
      expect(server).toBeUndefined()
      expect(runs).toEqual([])
    })
  })
})
