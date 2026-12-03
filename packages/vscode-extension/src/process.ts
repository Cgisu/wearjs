import { spawn } from 'child_process'
import type { Arg, Invocation } from './cli'
import type { ChildLike } from './preview'
import type { RunResult } from './devices'

const isWindows = (): boolean => process.platform === 'win32'

/**
 * What an argument may hold when it goes through `cmd.exe`: letters, digits
 * and punctuation that the shell leaves alone inside double quotes. It
 * excludes `"`, `%`, `!`, `^`, `&`, `|`, `<`, `>` and control characters,
 * which `cmd.exe` interprets even there or which end the quoting, so a
 * device name or a setting cannot add a command.
 */
const WINDOWS_SAFE_ARG = /^[\p{L}\p{N}\p{M} _.,:;=+@#'’()[\]{}~$\\/-]*$/u

/**
 * On Windows, `npx` and `pnpm` are `.cmd` files that only a shell can start,
 * and Node joins the arguments of a shell child without quoting them. Every
 * argument is checked against WINDOWS_SAFE_ARG and put in double quotes; one
 * that does not pass is refused rather than escaped. A trailing backslash is
 * refused too: it would escape the closing quote.
 */
export const windowsArg = (value: string): string => {
  if (!WINDOWS_SAFE_ARG.test(value) || value.endsWith('\\')) {
    throw new Error(
      `"${value}" has characters that the Windows command shell would interpret; rename the device or change the wearjs.cliCommand setting.`,
    )
  }
  return `"${value}"`
}

export const processArgs = (
  invocation: Invocation,
  windows: boolean = isWindows(),
): { command: string; args: string[] } => {
  const text = (arg: Arg): string => (windows ? windowsArg(arg.value) : arg.value)
  return { command: text(invocation.command), args: invocation.args.map(text) }
}

/**
 * Run a command and collect its output. Stdin is closed so a prompt (npx
 * offering to install a package) fails instead of waiting for input.
 */
export const runCapture =
  (timeoutMs = 60_000) =>
  (invocation: Invocation, cwd: string): Promise<RunResult> =>
    new Promise(resolve => {
      let planned: { command: string; args: string[] }
      try {
        planned = processArgs(invocation)
      } catch (error) {
        resolve({ code: null, stdout: '', stderr: '', error: (error as Error).message })
        return
      }
      const { command, args } = planned
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (result: RunResult): void => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(result)
        }
      }
      const child = spawn(command, args, {
        cwd,
        shell: isWindows(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const timer = setTimeout(() => {
        child.kill()
        finish({ code: null, stdout, stderr, error: `timed out after ${timeoutMs / 1000} s` })
      }, timeoutMs)
      child.stdout.on('data', chunk => {
        stdout += String(chunk)
      })
      child.stderr.on('data', chunk => {
        stderr += String(chunk)
      })
      child.on('error', error => {
        finish({
          code: null,
          stdout,
          stderr,
          error: (error as NodeJS.ErrnoException).code ?? error.message,
        })
      })
      child.on('close', code => finish({ code, stdout, stderr }))
    })

/**
 * Start the dev server. On POSIX it leads its own process group so that
 * stopping it reaches the process `npx` starts in turn (killing only the
 * `npx` process can leave the server holding its port).
 */
export const spawnServer = (invocation: Invocation, cwd: string): ChildLike => {
  const { command, args } = processArgs(invocation)
  return spawn(command, args, {
    cwd,
    shell: isWindows(),
    detached: !isWindows(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** Stop a child started by `spawnServer` and its descendants. */
export const stopProcessTree = (child: ChildLike): void => {
  const pid = (child as unknown as { pid?: number }).pid
  if (pid === undefined) {
    return
  }
  if (isWindows()) {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }).on(
      'error',
      () => undefined,
    )
    return
  }
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Already gone.
    }
  }
}
