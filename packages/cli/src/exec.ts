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

/** True when `command` resolves on the user's PATH. */
export type CommandChecker = (command: string) => boolean

export const commandExists: CommandChecker = command => {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  return spawnSync(probe, [command], { stdio: 'ignore' }).status === 0
}
