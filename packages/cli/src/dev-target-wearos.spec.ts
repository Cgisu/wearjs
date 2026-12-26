import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { addPlatform, platformContext } from './commands/add'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import { startDevTarget } from './commands/dev-target'
import type { DevTargetDeps, DevTargetSession } from './commands/dev-target'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import type { StreamExit, StreamHandle } from './exec'
import { getPlatformDefinition } from './platforms'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { DEV_CONFIG, devConfigInput, devConfigShellCommand } from './platforms/wearos-devchannel'
import { GRADLE_WRAPPER_ARGS } from './platforms/wearos'
import { installWorkspacePlugins } from '../test/workspace-plugins'

const PREVIEW_ENTRY = stagePreviewEntry()
const WAIT = 20000
const APP_ID = 'com.example.devapp'

const DEBUG_CHANNEL = 'app/src/debug/java/wearjs/shell/WearDevChannel.kt'
const RELEASE_CHANNEL = 'app/src/release/java/wearjs/shell/WearDevChannel.kt'
const CHANNEL_TEST = 'app/src/testDebug/java/wearjs/shell/WearDevChannelTest.kt'

const ADB_BOTH = [
  'List of devices attached',
  'emulator-5554          device product:sdk_gwear model:Wear_OS_Emulator device:emu transport_id:1',
  'R5CT1234ABC           device usb:1-1 product:wear model:Galaxy_Watch transport_id:2',
  '',
].join('\n')
const ADB_EMULATOR = ADB_BOTH.split('\n').slice(0, 2).join('\n') + '\n'
const ADB_WATCH = [ADB_BOTH.split('\n')[0], ADB_BOTH.split('\n')[2], ''].join('\n')
const ADB_NONE = 'List of devices attached\n\n'

// ---------------------------------------------------------------------------
// The generated project

describe('the generated Wear OS shell', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-wearos-shell-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: APP_ID })
    installWorkspacePlugins(dir)
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const files = (): { path: string; content: string; scaffold?: boolean }[] => {
    const definition = getPlatformDefinition('wearos')
    return definition
      .generate(platformContext(dir, definition))
      .map(file => ({ path: file.path, content: file.content.toString(), scaffold: file.scaffold }))
  }
  const file = (name: string): string => {
    const found = files().find(item => item.path === name)
    if (!found) {
      throw new Error(`${name} is not generated`)
    }
    return found.content
  }

  it('has the channel in the debug source set and a stand-in in the release one, both managed', () => {
    for (const name of [DEBUG_CHANNEL, RELEASE_CHANNEL, CHANNEL_TEST]) {
      const found = files().find(item => item.path === name)
      expect(found).toBeDefined()
      expect(found!.scaffold).toBeUndefined()
    }
    expect(file(DEBUG_CHANNEL)).toContain('class WearDevChannel internal constructor')
    expect(file(RELEASE_CHANNEL)).toContain('class WearDevChannel private constructor')
  })

  it('keeps every network detail out of the release stand-in', () => {
    const release = file(RELEASE_CHANNEL)
    for (const forbidden of [
      /HttpURLConnection/,
      /java\.net/,
      /__wear/,
      /token/i,
      /wearDev/,
      /Thread/,
      /\bhello\b/i,
      /devtools/i,
      /function/,
    ]) {
      expect(release).not.toMatch(forbidden)
    }
    expect(release).toContain(
      'fun start(runtime: WearRuntime, directory: File): WearDevChannel? = null',
    )
    expect(release).toContain('const val TRANSPORT_SCRIPT = ""')
  })

  it('has the same entry points in both variants', () => {
    for (const name of [DEBUG_CHANNEL, RELEASE_CHANNEL]) {
      const source = file(name)
      expect(source).toContain('fun start(runtime: WearRuntime, directory: File): WearDevChannel?')
      expect(source).toContain('fun post(json: String)')
      expect(source).toContain('fun stop()')
      expect(source).toContain('const val TRANSPORT_SCRIPT')
    }
  })

  it('refers to the channel from main only through those entry points', () => {
    const main = files().filter(item => item.path.startsWith('app/src/main/'))
    let mentions = 0
    for (const item of main) {
      for (const match of item.content.matchAll(/WearDevChannel(\??)(\.\w+)?/g)) {
        mentions++
        const member = match[2]
        expect(member === undefined || ['.start', '.TRANSPORT_SCRIPT'].includes(member)).toBe(true)
      }
      // Only these members of a channel instance are used.
      for (const match of item.content.matchAll(/devChannel\??\.(\w+)/g)) {
        expect(['post', 'stop']).toContain(match[1])
      }
      expect(item.content).not.toMatch(
        /DevChannelConfig|DevProtocol|UrlConnectionHttp|DevHttp|DevOutbox/,
      )
    }
    expect(mentions).toBeGreaterThan(2)
  })

  it('evaluates the transport script only when a channel exists', () => {
    const runtime = file('app/src/main/java/wearjs/shell/WearRuntime.kt')
    expect(runtime).toMatch(
      /if \(channel != null\) \{\s*evaluateOnJsThread\(WearDevChannel\.TRANSPORT_SCRIPT, "devchannel\.js"\)/,
    )
    expect(runtime).toContain('"devchannel.post" -> devChannel?.post(payload)')
    expect(runtime).toContain('devChannel?.stop()')
    expect(file('app/src/main/java/wearjs/shell/MainActivity.kt')).toContain('runtime.start()')
    expect(makeBootstrapJs('wearos')).not.toContain('devchannel')
  })

  it('embeds the shared transport script', () => {
    expect(file(DEBUG_CHANNEL)).toContain(devTransportScript)
    expect(devTransportScript).not.toMatch(/[$\\]|"""/)
    expect(devTransportScript).not.toMatch(/=>|\b(const|let|class|async)\b|`/)
  })

  it('defines a transport that posts through the host, after the shell bootstrap', () => {
    const calls: string[][] = []
    const context: Record<string, unknown> = {
      __wearHost: (op: string, payload: string) => calls.push([op, payload]),
    }
    context.globalThis = context
    vm.createContext(context)
    vm.runInContext(makeBootstrapJs('wearos'), context)
    expect(context.__wearDevtoolsTransport).toBeUndefined()
    vm.runInContext(devTransportScript, context)
    ;(context.__wearDevtoolsTransport as { post(json: string): void }).post('[1]')
    expect(calls).toEqual([['devchannel.post', '[1]']])
  })

  it('adds no permission, dependency or cleartext change', () => {
    const manifest = file('app/src/main/AndroidManifest.xml')
    expect(
      [...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map(m => m[1]),
    ).toEqual([
      'android.permission.INTERNET',
      // Target API 36: the activity observes ambient mode on Wear OS 6.
      'android.permission.WAKE_LOCK',
      'android.permission.VIBRATE',
    ])
    expect(manifest).not.toMatch(/WearDevChannel|wearDev/)
    expect(manifest).toContain('android:usesCleartextTraffic="${usesCleartextTraffic}"')
    const gradle = file('app/build.gradle')
    expect(gradle).toContain("debug {\n      manifestPlaceholders = [usesCleartextTraffic: 'true']")
    expect(gradle).toContain(
      "release {\n      manifestPlaceholders = [usesCleartextTraffic: 'false']",
    )
    const dependencies = gradle
      .split('\n')
      .filter(line =>
        /^\s*(implementation|testImplementation|androidTestImplementation|debugImplementation|releaseImplementation)\b/.test(
          line,
        ),
      )
      .map(line => line.trim())
    expect(dependencies).toEqual([
      "implementation 'androidx.activity:activity-compose:1.9.3'",
      "implementation 'androidx.core:core-splashscreen:1.2.0'",
      "implementation 'androidx.wear.compose:compose-material3:1.7.2'",
      "implementation 'androidx.wear.compose:compose-foundation:1.7.2'",
      "implementation 'androidx.wear:wear:1.4.0'",
      "implementation 'androidx.wear:wear-input:1.2.0'",
      "implementation 'androidx.compose.material:material-icons-core:1.7.8'",
      "testImplementation 'junit:junit:4.13.2'",
      "testImplementation 'org.json:json:20240303'",
      "androidTestImplementation 'androidx.test.ext:junit:1.3.0'",
      "androidTestImplementation 'androidx.test:runner:1.7.0'",
      "androidTestImplementation 'androidx.test.espresso:espresso-core:3.7.0'",
      "androidTestImplementation 'androidx.compose.ui:ui-test-junit4:1.10.0'",
      "debugImplementation 'androidx.compose.ui:ui-test-manifest:1.10.0'",
    ])
  })

  it('generates the JVM tests of the channel into the debug unit-test source set', () => {
    expect(file(CHANNEL_TEST)).toContain('class WearDevChannelTest')
    expect(file('app/src/test/java/wearjs/shell/RenderTreeParseTest.kt')).toContain(
      'class RenderTreeParseTest',
    )
    expect(file(CHANNEL_TEST)).toContain('fun backoffDoublesFromOneSecondToFifteenAndResets')
  })

  it('writes balanced Kotlin', () => {
    for (const name of [DEBUG_CHANNEL, RELEASE_CHANNEL, CHANNEL_TEST]) {
      const source = file(name)
      for (const [open, close] of ['{}', '()', '[]']) {
        expect(source.split(open).length).toBe(source.split(close).length)
      }
    }
  })

  it('is written by the first sync only: the second sync changes nothing', () => {
    addPlatform(dir, 'wearos')
    for (const dev of [true, false]) {
      syncProject(dir, 'wearos', { dev })
      expect(syncProject(dir, 'wearos', { dev })[0].refreshed).toEqual([])
    }
    const marker = fs.readFileSync(path.join(dir, 'platforms/wearos/.wear/generated.json'), 'utf8')
    for (const name of [DEBUG_CHANNEL, RELEASE_CHANNEL, CHANNEL_TEST]) {
      expect(marker).toContain(name)
      expect(fs.existsSync(path.join(dir, 'platforms/wearos', name))).toBe(true)
    }
  })

  it('adds the files once to a project created before the channel existed', () => {
    addPlatform(dir, 'wearos')
    for (const name of [DEBUG_CHANNEL, RELEASE_CHANNEL, CHANNEL_TEST]) {
      fs.rmSync(path.join(dir, 'platforms/wearos', name))
    }
    const refreshed = syncProject(dir, 'wearos', { dev: true })[0].refreshed
    expect(refreshed).toEqual(
      expect.arrayContaining([DEBUG_CHANNEL, RELEASE_CHANNEL, CHANNEL_TEST]),
    )
    expect(syncProject(dir, 'wearos', { dev: true })[0].refreshed).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// wear dev --target wearos

interface Call {
  command: string
  args: string[]
  cwd?: string
  input?: string
}

class FakeLog implements StreamHandle {
  lineListeners: ((line: string) => void)[] = []
  exitListeners: ((exit: StreamExit) => void)[] = []
  killed = false
  exited = false
  constructor(
    readonly command: string,
    readonly args: string[],
  ) {}
  onLine(listener: (line: string) => void): void {
    this.lineListeners.push(listener)
  }
  onExit(listener: (exit: StreamExit) => void): void {
    this.exitListeners.push(listener)
  }
  kill(): void {
    this.killed = true
    this.end(null)
  }
  say(line: string): void {
    this.lineListeners.forEach(listener => listener(line))
  }
  end(code: number | null): void {
    if (!this.exited) {
      this.exited = true
      this.exitListeners.forEach(listener => listener({ code }))
    }
  }
}

const request = (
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

const until = async (condition: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 400; i++) {
    if (condition()) {
      return
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** The settings a `run-as` step writes into the channel file, as the app reads them. */
/** The settings of the channel file's text, one `key=value` line each. */
const configOf = (text: string): Record<string, string> =>
  Object.fromEntries([...text.matchAll(/^(\w+)=(\S+)$/gm)].map(match => [match[1], match[2]]))

describe('wear dev --target wearos', () => {
  let dir: string
  let tmp: string
  let lines: string[]
  let runs: Call[]
  let captures: Call[]
  let logs: FakeLog[]
  let server: DevServer | undefined
  let session: DevTargetSession | undefined
  let adbOutput: string
  let failStep: string | undefined
  let pidAnswer: { code: number; stdout: string }
  let sleeps: number[]
  let onLaunch: ((config: Record<string, string>) => void) | undefined
  /** What the last `run-as` step wrote: the channel file on the fake device. */
  let written: Record<string, string>
  let adbAvailable: boolean

  const makeDeps = (): DevTargetDeps => ({
    runner: async (command, args, options) => {
      runs.push({
        command,
        args,
        cwd: options?.cwd,
        ...(options?.input === undefined ? {} : { input: options.input }),
      })
      // "gradle wrapper" creates the wrapper script that the next step runs.
      if (command === 'gradle' && args[0] === 'wrapper' && options?.cwd) {
        fs.writeFileSync(path.join(options.cwd, 'gradlew'), '#!/bin/sh\n')
      }
      // The run-as step writes its standard input into the channel file.
      if (args.some(arg => arg.startsWith('run-as '))) {
        written = configOf(options?.input ?? '')
      }
      if (args.includes('start')) {
        onLaunch?.(written)
      }
      return { code: failStep !== undefined && args.includes(failStep) ? 1 : 0 }
    },
    checker: command => command !== 'adb' || adbAvailable,
    capture: async (command, args, options) => {
      captures.push({ command, args, cwd: options?.cwd })
      if (args[0] === 'devices') {
        return { code: 0, stdout: adbOutput }
      }
      if (args.includes('pidof')) {
        return pidAnswer
      }
      return { code: 0, stdout: '' }
    },
    freeDiskGb: () => 100,
    spawnStream: (command, args) => {
      const log = new FakeLog(command, args)
      logs.push(log)
      return log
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
    sync: () => [{ platform: 'wearos', bundleBytes: 2048, refreshed: [] }],
    newClientId: () => 'client-1',
    log: line => lines.push(line),
    sleep: async ms => {
      sleeps.push(ms)
    },
  })

  const start = async (device?: boolean | string): Promise<DevTargetSession> => {
    session = await startDevTarget(dir, { target: 'wearos', device }, makeDeps())
    return session
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-devtarget-wearos-'))
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-devtarget-wearos-tmp-'))
    fs.writeFileSync(path.join(tmp, 'devtools.js'), 'globalThis.WearDevtools = {}\n')
    fs.writeFileSync(path.join(tmp, 'devtools.css'), '\n')
    initProject({ projectDir: dir, appName: 'Dev App', appId: APP_ID })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    addPlatform(dir, 'wearos')
    lines = []
    runs = []
    captures = []
    logs = []
    server = undefined
    session = undefined
    adbOutput = ADB_BOTH
    failStep = undefined
    pidAnswer = { code: 0, stdout: '4321\n' }
    sleeps = []
    onLaunch = undefined
    written = {}
    adbAvailable = true
  })

  afterEach(async () => {
    await session?.close()
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const commands = (): string[][] => runs.map(call => [call.command, ...call.args])
  const reverseRemovals = (): string[][] =>
    captures
      .filter(call => call.args.includes('--remove'))
      .map(call => [call.command, ...call.args])

  describe('on an emulator', () => {
    it(
      'builds a debug app, installs it on the emulator, writes the channel file and launches it',
      async () => {
        const started = await start()
        const port = started.server.port
        expect(commands()).toEqual([
          ['gradle', ...GRADLE_WRAPPER_ARGS],
          ['./gradlew', 'assembleDebug'],
          [
            'adb',
            '-s',
            'emulator-5554',
            'install',
            '-r',
            'app/build/outputs/apk/debug/app-debug.apk',
          ],
          [
            'adb',
            '-s',
            'emulator-5554',
            'shell',
            `run-as ${APP_ID} sh -c 'umask 077; mkdir -p no_backup && cat > no_backup/${DEV_CONFIG.file}'`,
          ],
          [
            'adb',
            '-s',
            'emulator-5554',
            'shell',
            'am',
            'start',
            '-S',
            '-n',
            `${APP_ID}/wearjs.shell.MainActivity`,
          ],
        ])
        expect(runs.find(call => call.input !== undefined)?.input).toBe(
          `server=http://10.0.2.2:${port}\ntoken=${started.server.deviceToken}\nclient=client-1\n`,
        )
        expect(runs.every(call => call.cwd?.endsWith(path.join('platforms', 'wearos')))).toBe(true)
        expect(lines.some(line => line.includes('Type r then Enter to relaunch'))).toBe(true)
        expect(lines.some(line => line.includes('bundling the app with developer tools on'))).toBe(
          true,
        )
      },
      WAIT,
    )

    it(
      'uses the wrapper when the project has one',
      async () => {
        fs.writeFileSync(path.join(dir, 'platforms/wearos/gradlew'), '#!/bin/sh\n')
        await start()
        expect(commands()[0]).toEqual(['./gradlew', 'assembleDebug'])
      },
      WAIT,
    )

    it(
      'needs no reverse rule and removes none',
      async () => {
        const started = await start()
        expect(commands().some(command => command.includes('reverse'))).toBe(false)
        await started.close()
        expect(reverseRemovals()).toEqual([])
      },
      WAIT,
    )

    it(
      'follows the log of the app process and prefixes its lines',
      async () => {
        await start()
        expect(captures.find(call => call.args.includes('pidof'))!.args).toEqual([
          '-s',
          'emulator-5554',
          'shell',
          'pidof',
          APP_ID,
        ])
        expect(logs).toHaveLength(1)
        expect(logs[0].command).toBe('adb')
        expect(logs[0].args).toEqual(['-s', 'emulator-5554', 'logcat', '--pid=4321'])
        logs[0].say('I/wear js( 4321): hello\u001b[0m')
        expect(lines).toContain('[app] I/wear js( 4321): hello[0m')
      },
      WAIT,
    )

    it(
      'waits for the process and falls back to the shell tag without a process id',
      async () => {
        pidAnswer = { code: 1, stdout: '' }
        await start()
        expect(captures.filter(call => call.args.includes('pidof'))).toHaveLength(6)
        expect(sleeps).toEqual([300, 300, 300, 300, 300])
        expect(logs[0].args).toEqual(['-s', 'emulator-5554', 'logcat', '-s', 'wear'])
      },
      WAIT,
    )

    it(
      'relaunches with the same client id, without building, and restarts the log',
      async () => {
        const started = await start()
        // The channel file (the app deleted it when it read it), then the launch:
        // after the wrapper step, the build and the install.
        const launch = commands().slice(3, 5)
        expect(launch.map(command => command[3])).toEqual(['shell', 'shell'])
        const before = runs.length
        await started.relaunch()
        expect(runs).toHaveLength(before + 2)
        expect(commands().slice(before)).toEqual(launch)
        expect(started.clientId).toBe('client-1')
        expect(logs).toHaveLength(2)
        expect(logs[0].killed).toBe(true)
        expect(logs[1].args).toEqual(logs[0].args)
      },
      WAIT,
    )

    it(
      'stops the log stream and closes the server on close',
      async () => {
        const started = await start()
        const port = started.server.port
        await started.close()
        expect(logs[0].killed).toBe(true)
        await expect(request(port, '/')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
      },
      WAIT,
    )

    it(
      'reports the end of the log stream and keeps the server',
      async () => {
        const started = await start()
        logs[0].end(1)
        expect(lines.some(line => line.includes('log stream ended (exit code 1)'))).toBe(true)
        expect((await request(started.server.port, '/')).status).toBe(200)
      },
      WAIT,
    )

    it(
      'is not given a physical watch when none is wanted, and says so',
      async () => {
        adbOutput = ADB_WATCH
        await expect(start()).rejects.toThrow(/No Wear OS emulator is running/)
        expect(server).toBeUndefined()
        expect(runs).toEqual([])
      },
      WAIT,
    )
  })

  describe('on a watch', () => {
    it(
      'never picks the emulator and reverses the port before launching',
      async () => {
        const started = await start(true)
        const port = started.server.port
        expect(commands()).toEqual([
          ['gradle', ...GRADLE_WRAPPER_ARGS],
          ['./gradlew', 'assembleDebug'],
          [
            'adb',
            '-s',
            'R5CT1234ABC',
            'install',
            '-r',
            'app/build/outputs/apk/debug/app-debug.apk',
          ],
          ['adb', '-s', 'R5CT1234ABC', 'reverse', `tcp:${port}`, `tcp:${port}`],
          ['adb', '-s', 'R5CT1234ABC', 'shell', devConfigShellCommand(APP_ID)],
          [
            'adb',
            '-s',
            'R5CT1234ABC',
            'shell',
            'am',
            'start',
            '-S',
            '-n',
            `${APP_ID}/wearjs.shell.MainActivity`,
          ],
        ])
        expect(logs[0].args).toEqual(['-s', 'R5CT1234ABC', 'logcat', '--pid=4321'])
        // The settings reach the run-as step on its standard input; no command
        // line holds the device token.
        expect(runs.filter(call => call.input !== undefined)).toEqual([
          expect.objectContaining({
            args: ['-s', 'R5CT1234ABC', 'shell', devConfigShellCommand(APP_ID)],
            input: devConfigInput({
              server: `http://127.0.0.1:${port}`,
              token: started.server.deviceToken,
              client: 'client-1',
            }),
          }),
        ])
        expect(
          runs.filter(call => call.args.some(arg => arg.includes(started.server.deviceToken))),
        ).toEqual([])
      },
      WAIT,
    )

    it(
      'matches a watch by model or serial',
      async () => {
        await start('galaxy')
        expect(commands()[2].slice(0, 3)).toEqual(['adb', '-s', 'R5CT1234ABC'])
        await session!.close()
        session = undefined
        runs = []
        await start('r5ct')
        // The first start created the wrapper, so the build is the first step now.
        expect(commands()[0]).toEqual(['./gradlew', 'assembleDebug'])
        expect(commands()[1].slice(0, 3)).toEqual(['adb', '-s', 'R5CT1234ABC'])
      },
      WAIT,
    )

    it(
      'reverses the rule again on relaunch and removes it once on close',
      async () => {
        const started = await start(true)
        const port = started.server.port
        const before = runs.length
        await started.relaunch()
        expect(
          commands()
            .slice(before)
            .map(command => command.slice(3, 7)),
        ).toEqual([
          ['reverse', `tcp:${port}`, `tcp:${port}`],
          ['shell', commands()[runs.length - 2][4]],
          ['shell', 'am', 'start', '-S'],
        ])
        // A relaunch writes the channel file again: the app deleted it when it read it.
        expect(commands()[runs.length - 2][4]).toMatch(/^run-as com\.example\.devapp sh -c /)
        await started.close()
        await started.close().catch(() => undefined)
        expect(reverseRemovals()).toEqual([
          ['adb', '-s', 'R5CT1234ABC', 'reverse', '--remove', `tcp:${port}`],
        ])
      },
      WAIT,
    )

    it(
      'removes the rule when the launch fails after it, and closes the server',
      async () => {
        failStep = 'start'
        await expect(start(true)).rejects.toThrow(/"adb .* start .*" failed with exit code 1/)
        expect(reverseRemovals()).toHaveLength(1)
        await expect(request(server!.port, '/')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
      },
      WAIT,
    )

    it(
      'removes nothing when the build fails before the rule exists',
      async () => {
        failStep = 'assembleDebug'
        await expect(start(true)).rejects.toThrow(
          /"\.\/gradlew assembleDebug" failed with exit code 1/,
        )
        expect(reverseRemovals()).toEqual([])
        await expect(request(server!.port, '/')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
      },
      WAIT,
    )

    it('says so when no watch is connected, even with an emulator running', async () => {
      adbOutput = ADB_EMULATOR
      await expect(start(true)).rejects.toThrow(/No physical Wear OS watch is connected/)
      adbOutput = ADB_BOTH
      await expect(start('nothing-like-this')).rejects.toThrow(
        /No physical Wear OS watch matching "nothing-like-this"/,
      )
      expect(server).toBeUndefined()
      expect(runs).toEqual([])
    })
  })

  describe('failures', () => {
    it(
      'closes the server when the build or the launch fails',
      async () => {
        for (const step of ['assembleDebug', 'start']) {
          failStep = step
          await expect(start()).rejects.toThrow(/failed with exit code 1/)
          await expect(request(server!.port, '/')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
          expect(logs).toEqual([])
          server = undefined
          runs = []
        }
      },
      WAIT,
    )

    it(
      'keeps the server when the install fails, and installs without a build on relaunch',
      async () => {
        failStep = 'install'
        const started = await start()
        expect((await request(started.server.port, '/')).status).toBe(200)
        expect(logs).toEqual([])
        const before = runs.length
        failStep = undefined
        await started.relaunch()
        expect(
          commands()
            .slice(before)
            .map(command => command.slice(3, 5).join(' ').slice(0, 9)),
        ).toEqual(['install -', 'shell run', 'shell am'])
        expect(logs).toHaveLength(1)
        // The app is installed now: a relaunch only starts it.
        await started.relaunch()
        expect(commands().filter(command => command[3] === 'install')).toHaveLength(2)
      },
      WAIT,
    )

    it('stops before the server starts when adb is missing, nothing is attached or the project is absent', async () => {
      adbAvailable = false
      await expect(start()).rejects.toThrow(/"adb" was not found on your PATH/)
      adbAvailable = true
      adbOutput = ADB_NONE
      await expect(start()).rejects.toThrow(/No Wear OS emulator is running/)
      await expect(start(true)).rejects.toThrow(/No physical Wear OS watch is connected/)
      fs.rmSync(path.join(dir, 'platforms'), { recursive: true })
      await expect(start()).rejects.toThrow(/platforms\/wearos not found/)
      expect(server).toBeUndefined()
      expect(runs).toEqual([])
    })

    it('does not touch the watchOS flow: a Wear OS target needs no team id', async () => {
      await expect(start(true)).resolves.toBeDefined()
    })
  })

  describe('with a client that behaves like the channel', () => {
    interface ChannelClient {
      sessionId: string
      hello: { status: number }
      post(events: unknown[]): Promise<number>
      poll(waitSeconds: number): Promise<unknown[]>
    }

    /** Talks to the relay the way the Kotlin channel does, with the Host header the device would send. */
    const connect = async (
      config: Record<string, string>,
      appId: string,
      name: string,
    ): Promise<ChannelClient> => {
      const base = new URL(config[DEV_CONFIG.keys.server])
      const token = encodeURIComponent(config[DEV_CONFIG.keys.token])
      const headers = { Host: base.host, 'Content-Type': 'application/json' }
      const port = Number(server!.port)
      const hello = await request(port, `/__wear/device/hello?token=${token}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          clientId: config[DEV_CONFIG.keys.client],
          platform: 'wearos',
          appId,
          name,
          protocolVersion: 1,
        }),
      })
      const answer = JSON.parse(hello.body || '{}') as { sessionId?: string }
      const sessionId = answer.sessionId ?? ''
      return {
        sessionId,
        hello: { status: hello.status },
        post: async events =>
          (
            await request(
              port,
              `/__wear/device/events?token=${token}&session=${encodeURIComponent(sessionId)}`,
              { method: 'POST', headers, body: JSON.stringify(events) },
            )
          ).status,
        poll: async waitSeconds =>
          JSON.parse(
            (
              await request(
                port,
                `/__wear/device/commands?token=${token}&session=${encodeURIComponent(sessionId)}&wait=${waitSeconds}`,
                { headers },
              )
            ).body,
          ) as unknown[],
      }
    }

    it(
      'is accepted by the relay with the emulator address, and carries events and commands',
      async () => {
        let client: Promise<ChannelClient> | undefined
        onLaunch = config => {
          expect(config[DEV_CONFIG.keys.server]).toMatch(/^http:\/\/10\.0\.2\.2:\d+$/)
          client = connect(config, APP_ID, 'Wear_OS_Emulator')
        }
        const started = await start()
        const channel = await client!
        expect(channel.hello.status).toBe(200)
        expect(started.server.sessions.list()).toHaveLength(1)
        expect(started.server.sessions.list()[0]).toMatchObject({
          platform: 'wearos',
          appId: APP_ID,
          name: 'Wear_OS_Emulator',
        })

        expect(
          await channel.post([{ type: 'log', at: 1, level: 'info', message: 'from the watch' }]),
        ).toBeLessThan(300)

        const page = await request(started.server.port, '/')
        const toolToken = /events\?token=([0-9a-f]+)/.exec(page.body)![1]
        const sent = await request(
          started.server.port,
          `/__wear/sessions/commands?token=${toolToken}&session=${channel.sessionId}`,
          {
            method: 'POST',
            headers: { Origin: `http://127.0.0.1:${started.server.port}` },
            body: JSON.stringify({ type: 'requestSnapshot' }),
          },
        )
        expect(sent.status).toBe(204)
        expect(await channel.poll(5)).toEqual([{ type: 'requestSnapshot' }])
      },
      WAIT,
    )

    it(
      'is accepted by the relay with the address a reversed port gives',
      async () => {
        let client: Promise<ChannelClient> | undefined
        onLaunch = config => {
          expect(config[DEV_CONFIG.keys.server]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
          client = connect(config, APP_ID, 'Galaxy_Watch')
        }
        const started = await start(true)
        const channel = await client!
        expect(channel.hello.status).toBe(200)
        expect(
          await channel.post([{ type: 'log', at: 2, level: 'info', message: 'x' }]),
        ).toBeLessThan(300)
        expect(started.server.sessions.list()[0]).toMatchObject({
          platform: 'wearos',
          name: 'Galaxy_Watch',
        })
      },
      WAIT,
    )

    it(
      'keeps one session when the app is launched again with the same client id',
      async () => {
        const seen: Promise<ChannelClient>[] = []
        onLaunch = config => {
          seen.push(connect(config, APP_ID, 'Wear_OS_Emulator'))
        }
        const started = await start()
        const first = await seen[0]
        await started.relaunch()
        const second = await seen[1]
        expect(second.sessionId).toBe(first.sessionId)
        expect(started.server.sessions.list()).toHaveLength(1)
      },
      WAIT,
    )

    it(
      'is refused with a wrong token',
      async () => {
        let client: Promise<ChannelClient> | undefined
        onLaunch = config => {
          client = connect({ ...config, [DEV_CONFIG.keys.token]: 'wrong' }, APP_ID, 'x')
        }
        await start()
        const channel = await client!
        expect(channel.hello.status).toBeGreaterThanOrEqual(400)
        await until(() => true, 'nothing')
        expect(server!.sessions.list()).toEqual([])
      },
      WAIT,
    )
  })
})
