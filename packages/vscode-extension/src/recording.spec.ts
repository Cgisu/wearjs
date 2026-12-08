import { EventEmitter } from 'events'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { buildInvocation } from './cli'
import {
  attachConfiguration,
  isReplayDebugSession,
  listRecordingItems,
  parseInspectorAddress,
  recordingBody,
  recordingDetail,
  replayCommand,
  replayDebugCommand,
  ReplayDebugSession,
  scenarioCommand,
} from './recording'
import type { AttachConfiguration } from './recording'

const line = (subcommand: ReturnType<typeof replayCommand>): string => {
  const { args } = buildInvocation('', subcommand)
  return args.map(arg => arg.value).join(' ')
}

describe('replay commands', () => {
  it('build the command lines of the CLI', () => {
    expect(line(replayCommand('2026-12-04-0905-series-10'))).toBe(
      '--no -- wear replay 2026-12-04-0905-series-10',
    )
    expect(line(replayDebugCommand('a', 'error'))).toBe(
      '--no -- wear replay a --inspect=0 --break error',
    )
    expect(line(replayDebugCommand('a', 'start')).endsWith('--break start')).toBe(true)
    expect(line(scenarioCommand('a'))).toBe('--no -- wear replay a --to-scenario')
    expect(recordingBody('start')).toEqual({ action: 'start' })
  })

  it('pass a recording name as data, never as an option or a shell word', () => {
    const [, name] = replayDebugCommand('--list; rm -rf', 'error').args
    expect(name).toEqual({ value: '--list; rm -rf', strong: true })
    expect(scenarioCommand('--list; rm -rf').args[1]).toEqual({
      value: '--list; rm -rf',
      strong: true,
    })
  })
})

describe('the inspector address', () => {
  it('is read from the line the CLI prints', () => {
    expect(parseInspectorAddress('Waiting for a debugger on ws://127.0.0.1:41233/3f1c-9a')).toEqual(
      {
        url: 'ws://127.0.0.1:41233/3f1c-9a',
        host: '127.0.0.1',
        port: 41233,
      },
    )
    expect(
      parseInspectorAddress('\u001b[2mWaiting for a debugger on ws://127.0.0.1:9229/x\u001b[0m\r'),
    ).toMatchObject({ port: 9229 })
  })

  it('is refused for any other line, host or port', () => {
    for (const text of [
      'The replay stops before entry 4.',
      'Debugger listening on ws://127.0.0.1:9229/x',
      'Waiting for a debugger on ws://10.0.0.5:9229/x',
      'Waiting for a debugger on http://127.0.0.1:9229/x',
      'Waiting for a debugger on ws://127.0.0.1/x',
      'Waiting for a debugger on ws://127.0.0.1:99999/x',
    ]) {
      expect(parseInspectorAddress(text)).toBeUndefined()
    }
  })

  it('gives a node attach configuration for the editor debugger', () => {
    const address = parseInspectorAddress('Waiting for a debugger on ws://127.0.0.1:41233/3f1c')!
    expect(attachConfiguration(address, '/work/app', 'rec-1')).toEqual({
      type: 'node',
      request: 'attach',
      name: 'wear.js replay rec-1',
      address: '127.0.0.1',
      port: 41233,
      websocketAddress: 'ws://127.0.0.1:41233/3f1c',
      localRoot: '/work/app',
      sourceMaps: true,
      skipFiles: ['<node_internals>/**'],
      continueOnAttach: false,
      timeout: 30000,
    })
  })

  it("knows the replay's session by its name, as node or as the type the editor reports", () => {
    expect(isReplayDebugSession({ type: 'node', name: 'wear.js replay rec-1' })).toBe(true)
    // The editor's JavaScript debugger starts a node configuration as pwa-node.
    expect(isReplayDebugSession({ type: 'pwa-node', name: 'wear.js replay rec-1' })).toBe(true)
    expect(isReplayDebugSession({ type: 'pwa-node', name: 'Attach to app' })).toBe(false)
    expect(isReplayDebugSession({ type: 'python', name: 'wear.js replay rec-1' })).toBe(false)
  })
})

describe('the recordings of a project', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-recordings-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('are listed newest first with their platform and entries', () => {
    expect(listRecordingItems(dir)).toEqual([])
    const make = (name: string, header: string, records: string): void => {
      const folder = path.join(dir, '.wear', 'recordings', name)
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(path.join(folder, 'header.json'), header)
      fs.writeFileSync(path.join(folder, 'records.jsonl'), records)
    }
    make('2026-12-03-1100-a', '{"platform":"wearos"}', '{"n":0}\n{"gap":[1,2]}\n{"n":3}\n')
    make('2026-12-04-0905-b', 'not json', '{"n":0}\n')
    fs.mkdirSync(path.join(dir, '.wear', 'recordings', 'stray'))
    expect(listRecordingItems(dir)).toEqual([
      { name: '2026-12-04-0905-b', entries: 1 },
      { name: '2026-12-03-1100-a', platform: 'wearos', entries: 2 },
    ])
    expect(recordingDetail({ name: 'x', platform: 'wearos', entries: 1 })).toBe('wearos, 1 entry')
    expect(recordingDetail({ name: 'x', entries: 4 })).toBe('4 entries')
  })
})

describe('a replay under the debugger', () => {
  class FakeChild extends EventEmitter {
    stdout = new EventEmitter()
    stderr = new EventEmitter()
  }
  const make = (started = true) => {
    const children: FakeChild[] = []
    const stopped: FakeChild[] = []
    const configurations: AttachConfiguration[] = []
    const lines: string[] = []
    const session = new ReplayDebugSession({
      spawn: () => {
        const child = new FakeChild()
        children.push(child)
        return child
      },
      stop: child => {
        stopped.push(child as FakeChild)
      },
      startDebugging: async configuration => {
        configurations.push(configuration)
        return started
      },
      output: { appendLine: text => void lines.push(text) },
    })
    return { session, children, stopped, configurations, lines }
  }
  const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

  it('attaches once, to the address split across chunks', async () => {
    const { session, children, configurations } = make()
    const done = jest.fn()
    session.start('/work/app', '', 'rec', 'error', done)
    expect(session.running).toBe(true)
    children[0].stdout.emit('data', 'Waiting for a debugger on ws://127.0.0.1:4')
    children[0].stdout.emit('data', '1233/ab\nWaiting for a debugger on ws://127.0.0.1:41233/ab\n')
    await flush()
    expect(configurations).toHaveLength(1)
    expect(configurations[0]).toMatchObject({ port: 41233, localRoot: '/work/app' })
    children[0].emit('close', 1, null)
    expect(done).toHaveBeenCalledWith(undefined)
    expect(session.running).toBe(false)
  })

  it('stops the process when the debugger does not start, and when asked', async () => {
    const refused = make(false)
    refused.session.start('/work/app', '', 'rec', 'start', () => undefined)
    refused.children[0].stderr.emit('data', 'Waiting for a debugger on ws://127.0.0.1:9229/x\n')
    await flush()
    expect(refused.stopped).toEqual([refused.children[0]])
    expect(refused.lines).toContain('[wear.js] replay: the debugger did not start.')

    const asked = make()
    expect(asked.session.stop()).toBe(false)
    asked.session.start('/work/app', '', 'rec', 'start', () => undefined)
    expect(asked.session.stop()).toBe(true)
    expect(asked.stopped).toHaveLength(1)
  })

  it('reports a process that cannot start', () => {
    const { session, children } = make()
    const done = jest.fn()
    session.start('/work/app', '', 'rec', 'error', done)
    children[0].emit('error', new Error('spawn npx ENOENT'))
    expect(done).toHaveBeenCalledWith('spawn npx ENOENT')
    children[0].emit('close', null, null)
    expect(done).toHaveBeenCalledTimes(1)
  })
})
