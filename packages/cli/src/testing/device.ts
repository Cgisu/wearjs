import { createHash, randomBytes } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { isTestEvent } from '@wearjs/core/devtools'
import { startDevTarget, type DevTargetDeps } from '../commands/dev-target'
import type { DevServer } from '../commands/dev'
import { bundleIdLine } from '../commands/sync'
import { transcriptDifference } from './engines'
import {
  runScenario,
  settleSnapshots,
  type RunRecord,
  type ScenarioResult,
  type ScenarioRunOptions,
  type TestPlatform,
} from './scenarios'

/**
 * Scenarios on a device session: a simulator or an emulator that runs the
 * app's development build, started as `wear dev --target` starts it. Each
 * scenario reaches the app as one script through the reload path the
 * session has: `harness.js`, the files the Node run evaluated before the app
 * (`trace.js`, `driver.js`, the run's configuration, the scenario), then the
 * app's bundle. The answers and the timers stay the scenario's, and the
 * shell draws each screen with its native renderer. A scenario passes there
 * when its transcript equals the one of its run on Node.
 */

/** The folder of the scripted shell's files, shipped with the CLI. */
const TESTING = path.resolve(__dirname, '..', '..', 'testing')

/** What a device run does and does not do, printed before it starts. */
export const DEVICE_RUN_NOTE = [
  "Each scenario runs inside the app on the device: the device's engine, the shell's call path and the native renderer, with the scenario's answers and virtual time.",
  'Touch, the crown, scrolling, animation and the native plugin handlers are not exercised, and a scenario that relaunches the app is not run there.',
]

/** How long the app has to connect once it is launched. */
const SESSION_WAIT_MS = 240_000
/** How long one scenario may take on the device. */
const RESULT_WAIT_MS = 180_000
/** How long the app has to load its development build again at the end. */
const RESTORE_WAIT_MS = 30_000

export interface DeviceRunOptions extends Omit<ScenarioRunOptions, 'platforms'> {
  /** The platform of the simulator or emulator: `watchos` or `wearos`. */
  target: TestPlatform
  log?: (line: string) => void
  /** Overrides of the waits, for tests. */
  waits?: { session?: number; result?: number; restore?: number }
}

/** A file's code without the source map the run on Node reads its positions through. */
const withoutInlineMap = (code: string): string =>
  code.replace(/\n\/\/# sourceMappingURL=data:[^\n]*\n?$/, '\n')

/**
 * The script that runs one scenario in the app of a device session; `run`
 * tells its result apart from any other. The shell evaluated its own
 * bootstrap.js before it, so the run's copy is left out.
 */
export function deviceScript(record: RunRecord, run: string): string {
  const body = [
    `var __wearTestRun = ${JSON.stringify(run)};`,
    fs.readFileSync(path.join(TESTING, 'harness.js'), 'utf8'),
    ...record.setup.filter(([name]) => name !== 'bootstrap.js').map(([, code]) => code),
    ...record.app.map(([, code]) => withoutInlineMap(code)),
  ].join('\n;\n')
  return bundleIdLine(createHash('sha256').update(body).digest('hex').slice(0, 16)) + body
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** The session of the app the target launched, once the app says hello. */
async function waitForSession(
  server: DevServer,
  target: TestPlatform,
  ms: number,
): Promise<string> {
  const deadline = Date.now() + ms
  for (;;) {
    const session = server.sessions
      .list()
      .find(item => item.platform === target && item.status === 'connected')
    if (session) return session.id
    if (Date.now() > deadline) {
      throw new Error(`the app did not connect within ${Math.round(ms / 1000)} s of its launch`)
    }
    await sleep(250)
  }
}

interface DeviceResult {
  status: 'done' | 'fail' | 'relaunch'
  transcript?: string
  message?: string
}

/**
 * Follows the session's events while `start` reloads the app: the result
 * the harness posts for `run`, in parts, or the first error the shell
 * reports (a script that does not load, a rejection no handler took). A
 * reload makes the app say hello again, which ends a subscription; the next
 * one replays what the new script posted since.
 */
function followRun(
  server: DevServer,
  sessionId: string,
  run: string,
  ms: number,
  start: () => void,
): Promise<DeviceResult> {
  return new Promise(resolve => {
    const parts = new Map<number, string>()
    let stop: (() => void) | undefined
    let settled = false
    const settle = (result: DeviceResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      stop?.()
      resolve(result)
    }
    const timer = setTimeout(
      () =>
        settle({
          status: 'fail',
          message: `no result from the device within ${Math.round(ms / 1000)} s`,
        }),
      ms,
    )
    const listen = (replay: boolean): void => {
      if (settled) return
      const unsubscribe = server.sessions.subscribeEvents(
        sessionId,
        event => {
          const item = event as Record<string, unknown>
          if (item.type === 'error') {
            const context = typeof item.context === 'string' ? `${item.context}: ` : ''
            settle({
              status: 'fail',
              message: `the device reported ${context}${String(item.message)}`,
            })
            return
          }
          if (!isTestEvent(event) || event.run !== run) return
          parts.set(event.part, event.text)
          const count = event.of
          if (parts.size !== count) return
          const text = Array.from({ length: count }, (_, index) => parts.get(index) ?? '').join('')
          try {
            settle(JSON.parse(text) as DeviceResult)
          } catch {
            settle({ status: 'fail', message: 'the result from the device is not readable' })
          }
        },
        { replay, onEnd: () => setTimeout(() => listen(true), 100) },
      )
      // The replay can settle the run before the subscription is returned.
      if (settled) unsubscribe?.()
      else if (unsubscribe === undefined) setTimeout(() => listen(true), 250)
      else stop = unsubscribe
    }
    listen(false)
    start()
  })
}

/** Resolves once the app said hello again (it loaded a build), or after `ms`. */
function nextHello(server: DevServer, sessionId: string, ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms)
    let stop: (() => void) | undefined
    function done(): void {
      clearTimeout(timer)
      stop?.()
      resolve()
    }
    stop = server.sessions.subscribeEvents(sessionId, () => undefined, {
      replay: false,
      onEnd: done,
    })
  })
}

/** A result of the device beside the Node result it follows. */
function deviceResult(
  node: ScenarioResult,
  target: TestPlatform,
  fields: Partial<ScenarioResult>,
): ScenarioResult {
  const result: ScenarioResult = {
    ...node,
    device: target,
    transcript: [],
    snapshots: [],
    unused: [],
    notFromTable: [],
    ...fields,
  }
  delete result.tree
  delete result.calls
  return result
}

/**
 * Runs scenario files on Node and then on a device session of `target`:
 * the results come in pairs, Node's, then the device's. A scenario that did
 * not pass on Node does not run on the device. At the end the app gets its
 * development build back.
 */
export async function runScenarioFilesOnDevice(
  projectDir: string,
  files: readonly string[],
  options: DeviceRunOptions,
  deps: DevTargetDeps,
): Promise<ScenarioResult[]> {
  const log = options.log ?? (() => undefined)
  const { target } = options
  const pairs: { node: ScenarioResult; record?: RunRecord }[] = []
  for (const file of files) {
    let record: RunRecord | undefined
    const node = runScenario(projectDir, path.resolve(projectDir, file), target, {
      ...options,
      collect: given => {
        record = given
      },
    })
    settleSnapshots(projectDir, [node], options)
    pairs.push({ node, record: node.status === 'pass' ? record : undefined })
  }
  const notRun = (node: ScenarioResult): ScenarioResult =>
    deviceResult(node, target, {
      status: 'skip',
      message:
        node.status === 'skip' ? undefined : 'not run on the device: it did not pass on Node',
    })
  if (!pairs.some(pair => pair.record !== undefined)) {
    return pairs.flatMap(({ node }) => [node, notRun(node)])
  }
  DEVICE_RUN_NOTE.forEach(line => log(line))
  const session = await startDevTarget(
    projectDir,
    { target, server: { port: 0 } },
    // The dev session's hint about typing r does not apply to a test run.
    { ...deps, log: line => (line.startsWith('Type r then Enter') ? undefined : log(line)) },
  )
  const out: ScenarioResult[] = []
  try {
    const server = session.server
    const sessionId = await waitForSession(
      server,
      target,
      options.waits?.session ?? SESSION_WAIT_MS,
    )
    const baseline = server.deviceBundles.current()
    for (const { node, record } of pairs) {
      if (record === undefined) {
        out.push(node, notRun(node))
        continue
      }
      log(`${node.file}: ${node.name}, on the device`)
      const run = randomBytes(8).toString('hex')
      const outcome = await followRun(
        server,
        sessionId,
        run,
        options.waits?.result ?? RESULT_WAIT_MS,
        // The app's saved place stays for the reload at the end.
        () => server.deviceBundles.push(deviceScript(record, run), { keepSnapshot: true }),
      )
      if (outcome.status === 'relaunch') {
        out.push(
          node,
          deviceResult(node, target, {
            status: 'skip',
            message: 'not run on the device: the scenario relaunches the app',
          }),
        )
        continue
      }
      if (outcome.status === 'fail') {
        out.push(node, deviceResult(node, target, { status: 'fail', message: outcome.message }))
        continue
      }
      const text = outcome.transcript ?? ''
      const difference = transcriptDifference(record.text, text)
      let transcript: Record<string, unknown>[] = []
      try {
        transcript = JSON.parse(text) as Record<string, unknown>[]
      } catch {
        transcript = []
      }
      out.push(
        node,
        deviceResult(node, target, {
          status: difference.length === 0 ? 'pass' : 'fail',
          message:
            difference.length === 0
              ? undefined
              : ['the transcript on the device differs from the one on Node:', ...difference].join(
                  '\n',
                ),
          transcript,
        }),
      )
    }
    if (baseline !== undefined) {
      const loaded = nextHello(server, sessionId, options.waits?.restore ?? RESTORE_WAIT_MS)
      server.deviceBundles.push(baseline.code)
      await loaded
    }
  } finally {
    await session.close()
  }
  return out
}
