/**
 * Recording and replay from the editor. Everything here is data in, data
 * out, except `ReplayDebugSession`, which takes the process and the debugger
 * as parameters: the editor-facing code in extension.ts supplies them.
 */
import * as fs from 'fs'
import * as path from 'path'
import { buildInvocation } from './cli'
import type { Arg, Invocation, Subcommand } from './cli'
import type { ChildLike } from './preview'

/** The route of the dev server's Record, Stop and Replay (`ROUTE.recording` in the CLI). */
export const RECORDING_ROUTE = '/__wear/recording'

/** The body of a POST to the recording route that starts or stops a recording. */
export const recordingBody = (action: 'start' | 'stop'): { action: 'start' | 'stop' } => ({
  action,
})

/** The folder of a project's recordings, relative to the project. */
export const RECORDINGS_FOLDER = path.join('.wear', 'recordings')

const plain = (value: string): Arg => ({ value, strong: false })
const data = (value: string): Arg => ({ value, strong: true })

/** `wear replay --list`. */
export const listRecordingsCommand = (): Subcommand => ({
  label: 'replay --list',
  args: [plain('replay'), plain('--list')],
})

/** `wear replay <name>`: the report in a terminal. */
export const replayCommand = (name: string): Subcommand => ({
  label: `replay ${name}`,
  args: [plain('replay'), data(name)],
})

/**
 * `wear replay <name> --to-scenario`: the recording written as a scenario
 * file, `<name>.scenario.js` in `.wear/recordings/`, which the terminal names.
 */
export const scenarioCommand = (name: string): Subcommand => ({
  label: `replay ${name} --to-scenario`,
  args: [plain('replay'), data(name), plain('--to-scenario')],
})

/** Where the replay's `debugger` statement runs. */
export type BreakAt = 'start' | 'error'

/**
 * `wear replay <name> --inspect=0 --break <start|error>`: the port is a free
 * one, which the CLI prints.
 */
export const replayDebugCommand = (name: string, breakAt: BreakAt): Subcommand => ({
  label: `replay ${name} --inspect=0`,
  args: [plain('replay'), data(name), plain('--inspect=0'), plain('--break'), plain(breakAt)],
})

/** A recording of the project, as the quick pick shows it. */
export interface RecordingItem {
  name: string
  platform?: string
  entries: number
}

/** The recordings under `<project>/.wear/recordings/`, newest first (their names start with the time they began). */
export const listRecordingItems = (projectDir: string): RecordingItem[] => {
  const root = path.join(projectDir, RECORDINGS_FOLDER)
  let names: string[]
  try {
    names = fs
      .readdirSync(root, { withFileTypes: true })
      .filter(
        entry => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'header.json')),
      )
      .map(entry => entry.name)
  } catch {
    return []
  }
  return names
    .sort()
    .reverse()
    .map(name => {
      const dir = path.join(root, name)
      let platform: string | undefined
      try {
        const header = JSON.parse(fs.readFileSync(path.join(dir, 'header.json'), 'utf8')) as {
          platform?: unknown
        }
        platform = typeof header.platform === 'string' ? header.platform : undefined
      } catch {
        // Listed without its platform.
      }
      let entries = 0
      try {
        entries = fs
          .readFileSync(path.join(dir, 'records.jsonl'), 'utf8')
          .split('\n')
          .filter(line => line.startsWith('{"n":')).length
      } catch {
        // Listed with no entries.
      }
      return { name, ...(platform === undefined ? {} : { platform }), entries }
    })
}

/** The detail line of a quick pick: `watchos, 1243 entries`. */
export const recordingDetail = (item: RecordingItem): string =>
  `${item.platform === undefined ? '' : `${item.platform}, `}${item.entries} entr${item.entries === 1 ? 'y' : 'ies'}`

/** An inspector address as `wear replay --inspect` prints it. */
export interface InspectorAddress {
  /** The websocket address, `ws://127.0.0.1:<port>/<id>`. */
  url: string
  host: string
  port: number
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

/**
 * The address on the line `Waiting for a debugger on ws://127.0.0.1:<port>/<id>`
 * that the CLI prints. Only a loopback websocket address is accepted; any
 * other line gives undefined.
 */
export const parseInspectorAddress = (line: string): InspectorAddress | undefined => {
  const match = /^Waiting for a debugger on (ws:\/\/\S+)$/.exec(line.replace(ANSI, '').trim())
  if (match === null) {
    return undefined
  }
  try {
    const url = new URL(match[1])
    const port = Number(url.port)
    if (url.hostname !== '127.0.0.1' || !Number.isInteger(port) || port < 1 || port > 65535) {
      return undefined
    }
    return { url: match[1], host: url.hostname, port }
  } catch {
    return undefined
  }
}

/** The `node` attach configuration for `vscode.debug.startDebugging`. */
export interface AttachConfiguration {
  type: 'node'
  request: 'attach'
  name: string
  address: string
  port: number
  websocketAddress: string
  localRoot: string
  sourceMaps: true
  skipFiles: string[]
  continueOnAttach: false
  timeout: number
}

/** The start of the name of a replay's debug session. */
const REPLAY_SESSION_PREFIX = 'wear.js replay '

/**
 * The debug types of the editor's JavaScript debugger: the attach
 * configuration asks for `node`, and the session it starts reports `pwa-node`.
 */
const NODE_DEBUG_TYPES: ReadonlySet<string> = new Set(['node', 'pwa-node'])

/** A debug session of a replay, started from `attachConfiguration`. */
export const isReplayDebugSession = (session: { type: string; name: string }): boolean =>
  NODE_DEBUG_TYPES.has(session.type) && session.name.startsWith(REPLAY_SESSION_PREFIX)

/**
 * Attaches to the inspector of a replay. The replayed script carries the
 * composed map inline, so a pause shows the app's source; the project folder
 * is the local root of the files that map names.
 */
export const attachConfiguration = (
  address: InspectorAddress,
  projectDir: string,
  recording: string,
): AttachConfiguration => ({
  type: 'node',
  request: 'attach',
  name: `${REPLAY_SESSION_PREFIX}${recording}`,
  address: address.host,
  port: address.port,
  websocketAddress: address.url,
  localRoot: projectDir,
  sourceMaps: true,
  skipFiles: ['<node_internals>/**'],
  continueOnAttach: false,
  timeout: 30_000,
})

export interface ReplayDebugDeps {
  spawn(cwd: string, invocation: Invocation): ChildLike
  stop(child: ChildLike): void
  /** `vscode.debug.startDebugging`: true when the session started. */
  startDebugging(configuration: AttachConfiguration): Promise<boolean>
  output: { appendLine(line: string): void }
}

/**
 * A replay under a debugger: `wear replay --inspect=0 --break <where>` as a
 * child process, the debugger attached to the address it prints, the process
 * stopped when the debug session ends or the replay is stopped.
 */
export class ReplayDebugSession {
  private child: ChildLike | undefined

  constructor(private readonly deps: ReplayDebugDeps) {}

  get running(): boolean {
    return this.child !== undefined
  }

  /** Starts the replay of `name`; `done` is called once, with a problem or nothing, when the process has ended. */
  start(
    projectDir: string,
    cliSetting: string,
    name: string,
    breakAt: BreakAt,
    done: (problem: string | undefined) => void,
  ): void {
    const invocation = buildInvocation(cliSetting, replayDebugCommand(name, breakAt))
    const child = this.deps.spawn(projectDir, invocation)
    this.child = child
    let attached = false
    let ended = false
    const end = (problem?: string): void => {
      if (ended) {
        return
      }
      ended = true
      if (this.child === child) {
        this.child = undefined
      }
      done(problem)
    }
    const partial = { out: '', err: '' }
    const feed = (stream: 'out' | 'err', chunk: string | Buffer): void => {
      const lines = (partial[stream] + String(chunk)).split('\n')
      partial[stream] = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.replace(/\r$/, '')
        this.deps.output.appendLine(`[wear.js] replay: ${line}`)
        const address = parseInspectorAddress(line)
        if (address !== undefined && !attached) {
          attached = true
          void this.deps
            .startDebugging(attachConfiguration(address, projectDir, name))
            .then(started => {
              if (!started) {
                this.deps.output.appendLine('[wear.js] replay: the debugger did not start.')
                this.stop()
              }
            })
        }
      }
    }
    child.stdout?.on('data', chunk => feed('out', chunk))
    child.stderr?.on('data', chunk => feed('err', chunk))
    child.on('error', error => end(error.message))
    // The report's status (1 for differences, 3 for a replay that parted) is not a failure of the command.
    child.on('close', () => end())
  }

  /** Stops the replay's process; true when one was running. */
  stop(): boolean {
    if (this.child === undefined) {
      return false
    }
    this.deps.stop(this.child)
    return true
  }
}
