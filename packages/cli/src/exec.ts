import { spawn, spawnSync } from 'child_process'
import { StringDecoder } from 'string_decoder'

export interface RunResult {
  code: number
}

/**
 * Runs an external command, inheriting stdio so vendor tooling output
 * (xcodebuild, gradle, adb, simctl) streams straight to the user.
 */
export type CommandRunner = (
  command: string,
  args: string[],
  options?: { cwd?: string; env?: Record<string, string> },
) => Promise<RunResult>

export const runCommand: CommandRunner = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'inherit',
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
    })
    child.on('error', reject)
    child.on('close', code => resolve({ code: code ?? 1 }))
  })

export interface CaptureResult {
  code: number
  stdout: string
}

/**
 * Runs an external command and captures stdout (stderr still streams to the
 * user). For device queries — `simctl list --json`, `adb devices` — whose
 * output the CLI parses rather than shows.
 */
export type CommandCapturer = (
  command: string,
  args: string[],
  /** `quiet` drops stderr, for a probe whose failure the caller explains itself. */
  options?: { cwd?: string; quiet?: boolean },
) => Promise<CaptureResult>

export const captureCommand: CommandCapturer = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', options.quiet ? 'ignore' : 'inherit'],
      cwd: options.cwd,
    })
    let stdout = ''
    child.stdout.on('data', chunk => {
      stdout += String(chunk)
    })
    child.on('error', reject)
    child.on('close', code => resolve({ code: code ?? 1, stdout }))
  })

/** True when `command` resolves on the user's PATH. */
export type CommandChecker = (command: string) => boolean

export const commandExists: CommandChecker = command => {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  return spawnSync(probe, [command], { stdio: 'ignore' }).status === 0
}

/** Longest line the stream splitter keeps; the rest of a longer line is discarded. */
export const MAX_STREAM_LINE = 4 * 1024 * 1024

export interface LineSplitter {
  /** Add a chunk (bytes or text); returns the lines it completed. */
  push(chunk: Buffer | string): string[]
  /** The unfinished last line, if any; call when the stream ends. */
  flush(): string[]
}

/**
 * Split a byte or text stream into lines, whatever the chunk boundaries (also
 * inside a multi-byte character or between CR and LF). A line ends at LF or
 * CR LF; a lone CR stays in the line. A line longer than `maxLine` characters
 * is cut there and its remainder is discarded, so one runaway line cannot
 * exhaust memory.
 */
export function createLineSplitter(maxLine: number = MAX_STREAM_LINE): LineSplitter {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  // Set once the current line passed the limit: the rest of it is dropped.
  let skipping = false
  const endOfLine = (out: string[]): void => {
    out.push(!skipping && pending.endsWith('\r') ? pending.slice(0, -1) : pending)
    pending = ''
    skipping = false
  }
  const take = (text: string): string[] => {
    const out: string[] = []
    const parts = text.split('\n')
    parts.forEach((part, index) => {
      if (!skipping) {
        pending += part
        if (pending.length > maxLine) {
          pending = pending.slice(0, maxLine)
          skipping = true
        }
      }
      if (index < parts.length - 1) {
        endOfLine(out)
      }
    })
    return out
  }
  return {
    push: chunk => take(typeof chunk === 'string' ? chunk : decoder.write(chunk)),
    flush() {
      const out = take(decoder.end())
      if (pending.length > 0 || skipping) {
        endOfLine(out)
      }
      return out
    },
  }
}

export interface StreamExit {
  /** Exit code; null when the process was killed by a signal. */
  code: number | null
  /** Set when the process could not be started. */
  error?: Error
}

/** A long-running child process whose output is read line by line. */
export interface StreamHandle {
  /** Lines of stdout and stderr; lines that arrived before the first listener are delivered to it. */
  onLine(listener: (line: string) => void): void
  /** Called once when the process ends (or failed to start); also if it already ended. */
  onExit(listener: (exit: StreamExit) => void): void
  /** Ask the process to end (SIGTERM); idempotent. */
  kill(): void
}

export type StreamSpawner = (
  command: string,
  args: string[],
  options?: { cwd?: string; env?: Record<string, string> },
) => StreamHandle

/**
 * Start a command and stream its output; standard input is closed. Used for
 * processes that run for the whole session (`devicectl … --console`).
 */
export const spawnStream: StreamSpawner = (command, args, options = {}) => {
  const lineListeners: ((line: string) => void)[] = []
  const exitListeners: ((exit: StreamExit) => void)[] = []
  const backlog: string[] = []
  let exited: StreamExit | undefined
  const emit = (line: string): void => {
    if (lineListeners.length === 0) {
      backlog.push(line)
    }
    for (const listener of lineListeners) {
      listener(line)
    }
  }
  const finish = (exit: StreamExit): void => {
    if (exited) {
      return
    }
    exited = exit
    for (const listener of exitListeners) {
      listener(exit)
    }
  }
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: options.cwd,
    env: options.env ? { ...process.env, ...options.env } : process.env,
  })
  const splitters = [createLineSplitter(), createLineSplitter()]
  ;[child.stdout, child.stderr].forEach((stream, index) => {
    stream.on('data', (chunk: Buffer) => {
      for (const line of splitters[index].push(chunk)) {
        emit(line)
      }
    })
    stream.on('end', () => {
      for (const line of splitters[index].flush()) {
        emit(line)
      }
    })
  })
  child.on('error', error => finish({ code: null, error }))
  // "close" comes after both output streams ended, so every line was emitted.
  child.on('close', code => finish({ code }))
  return {
    onLine(listener) {
      lineListeners.push(listener)
      if (lineListeners.length === 1) {
        for (const line of backlog.splice(0)) {
          listener(line)
        }
      }
    },
    onExit(listener) {
      exitListeners.push(listener)
      if (exited) {
        listener(exited)
      }
    },
    kill() {
      if (!exited && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM')
      }
    },
  }
}
