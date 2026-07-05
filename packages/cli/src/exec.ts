import { spawn, spawnSync } from 'child_process'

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
  options?: { cwd?: string },
) => Promise<RunResult>

export const runCommand: CommandRunner = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', cwd: options.cwd })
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
  options?: { cwd?: string },
) => Promise<CaptureResult>

export const captureCommand: CommandCapturer = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'], cwd: options.cwd })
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
