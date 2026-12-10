import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { WEAR_VERSIONS } from '@wearjs/core'
import { stageProject } from '../../../test-support/stage-project'
import { addPlatform } from './commands/add'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import { projectShellFingerprint } from './commands/dev-fingerprint'
import type { DevTargetDeps } from './commands/dev-target'
import { starterAppJs } from './commands/init'
import { runTestsOnDevice } from './commands/test'
import { buildProgram } from './index'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { deviceScript } from './testing/device'
import { runScenario, type RunRecord, type TestPlatform } from './testing/scenarios'

/**
 * `wear test --target`: a scenario runs inside the app of a device session,
 * in front of the app in one script that `harness.js` drives from inside a
 * real shell. Here a shell made of the real bootstrap.js and transport script
 * in a context of its own stands for the one on a simulator: its timers are
 * real timers, it answers a render later, as a renderer does, and it tells the
 * script a phase and sends a tap that no step asked for.
 */

const PREVIEW_ENTRY = path.resolve(__dirname, '../../preview/src/index.ts')

const opens = `/* global __scenario */
__scenario({
  name: 'the starter opens a workout',
  steps: [
    async function (t) {
      await t.select(t.get('list'), 'run')
      t.equal(t.get('metric', 'Selected').value, 'run')
      await t.advance(5000)
      await t.back()
      t.equal(t.depth(), 0)
    },
  ],
})
`

const relaunches = `/* global __scenario */
__scenario({
  name: 'a relaunch',
  steps: [async function (t) { await t.relaunch() }],
})
`

// An app that calls a plugin of its own, requests a URL and sets a timer at
// launch, and warns with what each gives back.
const ANSWERED_APP = `import { getBridge } from '@wearjs/core'
import { defineApp, WScreen, WMetric } from '@wearjs/ui'

defineApp({
  state: {},
  screens: { home: () => WScreen({ title: 'Answers', body: [WMetric({ label: 'N', value: 1 })] }) },
}).start()
getBridge()
  .call('Vault', 'read', {})
  .then(data => console.warn('read ' + data.n))
fetch('https://api.example.com/goal')
  .then(response => response.text())
  .then(body => console.warn('fetched ' + body))
setTimeout(() => console.warn('tick'), 1000)
`

const ANSWERS = `/* global __scenario */
__scenario({
  name: 'answers and time',
  plugins: { 'Vault.read': { ok: { n: 7 } } },
  fetch: { 'https://api.example.com/goal': { status: 200, body: '{"goal":5}' } },
  steps: [async function (t) { await t.advance(2000) }],
})
`

const wrong = `/* global __scenario */
__scenario({
  name: 'a wrong title',
  steps: [function (t) { t.equal(t.screen().title, 'Home') }],
})
`

interface ShellOptions {
  platform: TestPlatform
  /** A refused render is answered with a failure, as a renderer that cannot decode it. */
  refuseRenders?: boolean
  /** A render is answered within the call that hands it over, not later. */
  answerAtOnce?: boolean
  /** The snapshot text the shell offers each script before it runs, as a reload offers it. */
  offer?: string
  post: (json: string) => void
}

/** A shell in a context of its own: the real bootstrap.js and transport script, and a script. */
class FakeShell {
  context: Record<string, unknown> = {}
  renders = 0
  loads: string[] = []
  /** The shell's holder of open requests (WearOpen): offered to the next script, else the script is told. */
  heldOpen: string | undefined
  private generation = 0
  private timers = new Map<number, NodeJS.Timeout>()

  constructor(readonly options: ShellOptions) {}

  private call(name: string, ...args: unknown[]): void {
    const fn = this.context[name]
    if (typeof fn === 'function') (fn as (...values: unknown[]) => void)(...args)
  }

  /** Evaluates the shell's scripts and `code` in a new context, as a reload does. */
  load(code: string): void {
    // A reload tells the script in front that the app leaves the front.
    this.call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: 'inactive' }))
    this.generation++
    const generation = this.generation
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.loads.push(code)
    const current = (): boolean => generation === this.generation
    const host = (op: string, ...payloads: string[]): null => {
      if (op === 'timer.set') {
        const spec = JSON.parse(payloads[0]) as { id: number; ms: number; repeat: boolean }
        const arm = (): void => {
          this.timers.set(
            spec.id,
            setTimeout(() => {
              if (!current()) return
              if (spec.repeat) arm()
              else this.timers.delete(spec.id)
              this.call('__wearTimerFire', spec.id)
            }, spec.ms),
          )
        }
        arm()
      } else if (op === 'timer.clear') {
        clearTimeout(this.timers.get(Number(payloads[0])))
        this.timers.delete(Number(payloads[0]))
      } else if (op === 'bridge' && payloads[1] === 'Ui' && payloads[2] === 'render') {
        this.renders++
        const callbackId = payloads[0]
        const answer = (): void => {
          if (!current()) return
          if (this.options.refuseRenders) {
            this.call(
              '__wearNativeResponse',
              callbackId,
              '',
              'INVALID_ARGUMENT',
              'invalid render payload',
            )
          } else {
            this.call('__wearNativeResponse', callbackId, 'null')
          }
        }
        if (this.options.answerAtOnce) answer()
        else setTimeout(answer, 3)
      } else if (op === 'devchannel.post') {
        this.options.post(payloads[0])
      } else if (op === 'devchannel.open') {
        this.heldOpen = payloads[0]
        setTimeout(() => {
          if (current()) this.call('__wearNativeEvent', 'Ui', 'open', '{}')
        }, 1)
      } else if (op === 'bridge' && payloads[1] === 'Ui' && payloads[2] === 'takeOpen') {
        const text = this.heldOpen
        this.heldOpen = undefined
        setTimeout(() => {
          if (current()) this.call('__wearNativeResponse', payloads[0], text ?? 'null')
        }, 1)
      }
      return null
    }
    this.context = { __wearHost: host }
    vm.createContext(this.context)
    vm.runInContext(makeBootstrapJs(this.options.platform), this.context)
    vm.runInContext(devTransportScript, this.context)
    if (this.options.offer !== undefined) this.call('__wearRestore', this.options.offer)
    if (this.heldOpen !== undefined) {
      this.call('__wearOpen', this.heldOpen)
      this.heldOpen = undefined
    }
    vm.runInContext(code, this.context)
    // What a shell sends on its own: the phase it tells a reloaded script,
    // then a move to the background and a tap.
    this.call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: 'active' }))
    setTimeout(() => {
      if (!current()) return
      this.call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: 'background' }))
      this.call(
        '__wearNativeEvent',
        'Ui',
        'action',
        JSON.stringify({ handlerId: 'h1', renderId: 1 }),
      )
    }, 1)
  }

  stop(): void {
    this.generation++
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }
}

interface Result {
  status: string
  transcript?: string
  message?: string
  state?: string
  snapshot?: string
}

/** The result the harness posted for `run`, once each of its parts arrived. */
async function resultOf(events: Record<string, unknown>[], run: string): Promise<Result> {
  const end = Date.now() + 20_000
  for (;;) {
    const parts = events.filter(event => event.type === 'test' && event.run === run)
    if (parts.length > 0 && parts.length === parts[0].of) {
      const text = parts
        .sort((a, b) => Number(a.part) - Number(b.part))
        .map(part => part.text)
        .join('')
      return JSON.parse(text) as Result
    }
    if (Date.now() > end) throw new Error(`no result for ${run}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

const starter = (files: Record<string, string>): string =>
  stageProject({
    files: {
      'wear.config.json': JSON.stringify({
        appId: 'com.example.starter',
        appName: 'Starter',
        appDir: 'app',
      }),
      'app/app.js': starterAppJs,
      ...files,
    },
  })

/** What the scenario's run on Node evaluated, and its transcript. */
function recordOf(project: string, file: string, platform: TestPlatform): RunRecord {
  let record: RunRecord | undefined
  const result = runScenario(project, path.join(project, file), platform, {
    collect: given => {
      record = given
    },
  })
  if (record === undefined) throw new Error(result.message ?? 'the run on Node did not pass')
  return record
}

describe('a scenario inside a shell', () => {
  let project = ''
  let shell: FakeShell | undefined
  beforeEach(() => {
    project = starter({ 'app/app.scenario.js': opens, 'app/relaunch.scenario.js': relaunches })
  })
  afterEach(() => {
    shell?.stop()
    fs.rmSync(project, { recursive: true, force: true })
  })

  it.each(['watchos', 'wearos'] as const)(
    'gives the transcript of the run on Node in a shell of %s, which draws each render',
    async platform => {
      const record = recordOf(project, 'app/app.scenario.js', platform)
      const events: Record<string, unknown>[] = []
      shell = new FakeShell({ platform, post: json => events.push(...JSON.parse(json)) })
      shell.load(deviceScript(record, 'run-1'))
      const result = await resultOf(events, 'run-1')
      expect(result).toEqual({ status: 'done', transcript: record.text })
      const renders = (JSON.parse(record.text) as Record<string, unknown>[]).filter(
        entry => entry.render !== undefined,
      )
      expect(renders.length).toBeGreaterThan(1)
      expect(shell.renders).toBe(renders.length)
      // The harness posts the result and nothing of the app's own tools.
      expect(events.every(event => event.type === 'test')).toBe(true)
    },
    30_000,
  )

  it('takes the answer of a render given within the call that hands it over', async () => {
    const record = recordOf(project, 'app/app.scenario.js', 'wearos')
    const events: Record<string, unknown>[] = []
    shell = new FakeShell({
      platform: 'wearos',
      answerAtOnce: true,
      post: json => events.push(...JSON.parse(json)),
    })
    shell.load(deviceScript(record, 'run-4'))
    expect(await resultOf(events, 'run-4')).toEqual({ status: 'done', transcript: record.text })
  })

  it("puts a render the shell refuses into the transcript as the app's error", async () => {
    const record = recordOf(project, 'app/app.scenario.js', 'watchos')
    const events: Record<string, unknown>[] = []
    shell = new FakeShell({
      platform: 'watchos',
      refuseRenders: true,
      post: json => events.push(...JSON.parse(json)),
    })
    shell.load(deviceScript(record, 'run-2'))
    const result = await resultOf(events, 'run-2')
    expect(result.status).toBe('done')
    const entries = JSON.parse(result.transcript ?? '[]') as Record<string, unknown>[]
    // The app reports a render whose answer is a failure (@wearjs/ui), and
    // the report is its console error.
    expect(entries).toContainEqual({
      console: expect.stringMatching(
        /^error: \[wear\] drawing render \d+: .*invalid render payload/,
      ) as unknown,
    })
    expect(result.transcript).not.toBe(record.text)
  })

  it("ends at a relaunch with the run's state, and the next script ends the run", async () => {
    const record = recordOf(project, 'app/relaunch.scenario.js', 'watchos')
    const events: Record<string, unknown>[] = []
    shell = new FakeShell({ platform: 'watchos', post: json => events.push(...JSON.parse(json)) })
    shell.load(deviceScript(record, 'run-3'))
    const relaunch = await resultOf(events, 'run-3')
    expect(relaunch.status).toBe('relaunch')
    expect(JSON.parse(relaunch.state ?? '{}').transcript).toContainEqual({ restart: true })
    shell.load(deviceScript(record, 'run-3b', { state: relaunch.state ?? '', snapshot: '' }))
    expect(await resultOf(events, 'run-3b')).toEqual({ status: 'done', transcript: record.text })
  })

  it.each(['watchos', 'wearos'] as const)(
    'runs the conformance kit, whose requests (t.open, relaunch with open, late) go through the holder of a shell of %s',
    async platform => {
      const conformance = path.resolve(__dirname, '../conformance')
      const kit = stageProject({
        files: {
          'wear.config.json': fs.readFileSync(
            path.join(conformance, 'apps/contract/wear.config.json'),
            'utf8',
          ),
          'app/app.js': fs.readFileSync(path.join(conformance, 'apps/contract/app/app.js'), 'utf8'),
          'app/kit.scenario.ts': fs.readFileSync(
            path.join(conformance, 'scenarios/kit.ts'),
            'utf8',
          ),
        },
      })
      try {
        const record = recordOf(kit, 'app/kit.scenario.ts', platform)
        const events: Record<string, unknown>[] = []
        const opened: string[] = []
        shell = new FakeShell({ platform, post: json => events.push(...JSON.parse(json)) })
        const load = shell.load.bind(shell)
        shell.load = code => {
          if (shell?.heldOpen !== undefined) opened.push(shell.heldOpen)
          load(code)
        }
        let run = 'kit-0'
        shell.load(deviceScript(record, run))
        let result = await resultOf(events, run)
        for (let n = 1; result.status === 'relaunch' && n < 5; n++) {
          run = `kit-${n}`
          shell.load(
            deviceScript(record, run, {
              state: result.state ?? '',
              snapshot: result.snapshot ?? '',
            }),
          )
          result = await resultOf(events, run)
        }
        expect(result).toEqual({ status: 'done', transcript: record.text })
        // The relaunch without late found its request in the shell's holder.
        expect(opened.map(text => (JSON.parse(text) as { route?: string }).route)).toEqual([
          'detail',
        ])
      } finally {
        fs.rmSync(kit, { recursive: true, force: true })
      }
    },
    60_000,
  )

  it.each(['watchos', 'wearos'] as const)(
    "gives the scenario's answers to a plugin call and a request, and its clock to a timer, in a shell of %s",
    async platform => {
      const app = starter({
        'app/app.js': ANSWERED_APP,
        'app/answers.scenario.js': ANSWERS,
      })
      try {
        const record = recordOf(app, 'app/answers.scenario.js', platform)
        const notes = (JSON.parse(record.text) as Record<string, unknown>[]).filter(
          entry => typeof entry.console === 'string',
        )
        expect(notes.map(entry => entry.console).sort()).toEqual([
          'warn: fetched {"goal":5}',
          'warn: read 7',
          'warn: tick',
        ])
        const events: Record<string, unknown>[] = []
        shell = new FakeShell({ platform, post: json => events.push(...JSON.parse(json)) })
        shell.load(deviceScript(record, 'run-5'))
        expect(await resultOf(events, 'run-5')).toEqual({
          status: 'done',
          transcript: record.text,
        })
      } finally {
        fs.rmSync(app, { recursive: true, force: true })
      }
    },
    30_000,
  )

  it('starts the app as on Node when the shell offers a snapshot', async () => {
    const app = starter({
      'app/app.js': starterAppJs.replace(
        'const app = defineApp({',
        'const app = defineApp({\n  restore: true,',
      ),
      'app/app.scenario.js': opens,
    })
    try {
      const record = recordOf(app, 'app/app.scenario.js', 'wearos')
      const events: Record<string, unknown>[] = []
      shell = new FakeShell({
        platform: 'wearos',
        // The detail screen of the swim workout, as the app saves it when it leaves the front.
        offer: JSON.stringify({
          v: 1,
          state: {},
          stack: [{ screenId: 'home' }, { screenId: 'detail', params: { workout: 'swim' } }],
        }),
        post: json => events.push(...JSON.parse(json)),
      })
      shell.load(deviceScript(record, 'run-6'))
      expect(await resultOf(events, 'run-6')).toEqual({ status: 'done', transcript: record.text })
    } finally {
      fs.rmSync(app, { recursive: true, force: true })
    }
  })

  it.each(['watchos', 'wearos'] as const)(
    'records the warning of a last step that awaits nothing, on Node and in a shell of %s',
    async platform => {
      const app = starter({
        'app/warns.scenario.js': `/* global __scenario */
__scenario({
  name: 'a warning at the end',
  steps: [function () { console.warn('at the end') }],
})
`,
      })
      try {
        const record = recordOf(app, 'app/warns.scenario.js', platform)
        expect(JSON.parse(record.text)).toContainEqual({ console: 'warn: at the end' })
        const events: Record<string, unknown>[] = []
        shell = new FakeShell({ platform, post: json => events.push(...JSON.parse(json)) })
        shell.load(deviceScript(record, 'run-7'))
        expect(await resultOf(events, 'run-7')).toEqual({
          status: 'done',
          transcript: record.text,
        })
      } finally {
        fs.rmSync(app, { recursive: true, force: true })
      }
    },
    30_000,
  )

  it('starts with the line that declares its content id', () => {
    const record = recordOf(project, 'app/app.scenario.js', 'watchos')
    expect(deviceScript(record, 'a')).toMatch(/^var __WEAR_BUNDLE_ID__ = "[0-9a-f]{16}";\n/)
    expect(deviceScript(record, 'a')).not.toBe(deviceScript(record, 'b'))
  })
})

// ---------------------------------------------------------------------------
// Over a device session

const SIMULATORS = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.watchOS-11-0': [
      { udid: 'SIM-1', name: 'Apple Watch', state: 'Booted', isAvailable: true },
    ],
  },
})

const request = (
  port: number,
  pathname: string,
  init: { method?: string; body?: string } = {},
): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, method: init.method ?? 'GET', agent: false },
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

/** The app on a simulator: it connects with the environment it was launched with, and reloads when told. */
class FakeDevice {
  readonly shell: FakeShell
  /** The reload instructions the app received, in order. */
  readonly reloads: Record<string, unknown>[] = []
  private session = ''
  private stopped = false
  private posting: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly env: Record<string, string>,
    private readonly projectDir: string,
  ) {
    this.shell = new FakeShell({ platform: 'watchos', post: json => this.post(json) })
  }

  private route(name: string): string {
    const token = this.env.SIMCTL_CHILD_WEAR_DEV_TOKEN
    return `/__wear/device/${name}?token=${token}${this.session ? `&session=${this.session}` : ''}`
  }

  private get port(): number {
    return Number(new URL(this.env.SIMCTL_CHILD_WEAR_DEV_SERVER).port)
  }

  private async hello(bundle?: string): Promise<void> {
    this.session = ''
    const answer = await request(this.port, this.route('hello'), {
      method: 'POST',
      body: JSON.stringify({
        clientId: this.env.SIMCTL_CHILD_WEAR_DEV_CLIENT,
        platform: 'watchos',
        protocolVersion: WEAR_VERSIONS.devtools,
        shell: projectShellFingerprint(this.projectDir, 'watchos'),
        ...(bundle === undefined ? {} : { bundle }),
      }),
    })
    this.session = (JSON.parse(answer.body) as { sessionId: string }).sessionId
  }

  private post(json: string): void {
    this.posting = this.posting.then(() =>
      request(this.port, this.route('events'), { method: 'POST', body: json }).catch(() => null),
    )
  }

  async start(): Promise<void> {
    await this.hello()
    void this.poll()
  }

  private async poll(): Promise<void> {
    while (!this.stopped) {
      let items: { channel?: string; bundle?: string }[]
      try {
        const answer = await request(this.port, `${this.route('commands')}&wait=1`)
        if (answer.status !== 200) return
        items = JSON.parse(answer.body) as typeof items
      } catch {
        return
      }
      for (const item of items) {
        if (item.channel !== 'reload' || item.bundle === undefined) continue
        this.reloads.push(item)
        const bundle = await request(this.port, this.route('bundle'))
        await this.hello(item.bundle)
        this.shell.load(bundle.body)
      }
    }
  }

  stop(): void {
    this.stopped = true
    this.shell.stop()
  }
}

describe('wear test --target watchos', () => {
  let dir = ''
  let tmp = ''
  let server: DevServer | undefined
  let device: FakeDevice | undefined

  beforeEach(() => {
    dir = starter({
      'app/app.scenario.js': opens,
      'app/relaunch.scenario.js': relaunches,
      'app/wrong.scenario.js': wrong,
    })
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-test-target-tmp-'))
    fs.writeFileSync(path.join(tmp, 'devtools.js'), 'globalThis.WearDevtools = {}\n')
    fs.writeFileSync(path.join(tmp, 'devtools.css'), '\n')
    addPlatform(dir, 'watchos')
    server = undefined
    device = undefined
  })

  afterEach(async () => {
    device?.stop()
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const deps = (lines: string[]): DevTargetDeps => ({
    runner: async (_command, args, options) => {
      if (args.includes('launch')) {
        device = new FakeDevice(options?.env as Record<string, string>, dir)
        await device.start()
      }
      return { code: 0 }
    },
    checker: () => true,
    hostPlatform: 'darwin',
    capture: async (command, args) => {
      if (command === 'xcode-select') {
        return { code: 0, stdout: '/Applications/Xcode.app/Contents/Developer\n' }
      }
      return { code: 0, stdout: args.includes('simctl') ? SIMULATORS : '' }
    },
    freeDiskGb: () => 100,
    spawnStream: () => {
      throw new Error('a simulator run starts no console')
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
    tmpDir: tmp,
  })

  it('runs each scenario on Node and then in the app, and gives the app its build back', async () => {
    const lines: string[] = []
    const run = await runTestsOnDevice(
      dir,
      { target: 'watchos', log: line => lines.push(line) },
      deps(lines),
    )
    expect(run.lines.filter(line => !line.startsWith(' '))).toEqual([
      'pass  app/app.scenario.js  watchOS  the starter opens a workout',
      'pass  app/app.scenario.js  watchOS, device  the starter opens a workout',
      'pass  app/relaunch.scenario.js  watchOS  a relaunch',
      'pass  app/relaunch.scenario.js  watchOS, device  a relaunch',
      'fail  app/wrong.scenario.js  watchOS  a wrong title',
      'skip  app/wrong.scenario.js  watchOS, device  a wrong title',
      '4 passed, 1 failed, 1 skipped',
    ])
    expect(run.lines).toContain('      not run on the device: it did not pass on Node')
    expect(run.exitCode).toBe(1)
    expect(lines[0]).toMatch(/^Each scenario runs inside the app on the device/)
    expect(lines.some(line => line.startsWith('Type r then Enter'))).toBe(false)
    // The app ran the scenarios' scripts (the relaunch's twice) and then its
    // development build again.
    const loads = device?.shell.loads ?? []
    expect(loads).toHaveLength(4)
    expect(loads[3]).toBe(server?.deviceBundles.current()?.code)
    expect(loads[3]).toContain('__WEAR_BUNDLE_ID__')
    expect(loads[0]).toContain('__wearTestRun')
    expect(loads[2]).toContain('__conformanceResume(')
    // The scenarios' reloads leave the app's saved snapshot in place; the
    // last reload, of the development build, offers it.
    expect(device?.reloads.map(item => item.keepSnapshot)).toEqual([true, true, true, undefined])
  }, 90_000)

  it('refuses another platform, an engine with it, and an unknown target', async () => {
    const lines: string[] = []
    await expect(runTestsOnDevice(dir, { target: 'tizen' }, deps(lines))).rejects.toThrow(
      '--target is one of watchos, wearos, not "tizen"',
    )
    await expect(
      runTestsOnDevice(dir, { target: 'watchos', engine: 'quickjs' }, deps(lines)),
    ).rejects.toThrow('--target and --engine are separate runs: give one of them')
    await expect(
      runTestsOnDevice(dir, { target: 'watchos', platform: 'wearos' }, deps(lines)),
    ).rejects.toThrow('--target watchos runs the scenarios of watchos, not of wearos')
  })

  it('is an option of wear test', () => {
    const command = buildProgram(dir).commands.find(candidate => candidate.name() === 'test')
    expect(command?.options.map(option => option.long)).toContain('--target')
  })
})
