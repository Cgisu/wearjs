import { spawn } from 'child_process'
import type { Arg, Invocation } from './cli'
import type { ChildLike } from './preview'
import type { RunResult } from './devices'

const isWindows = (): boolean => process.platform === 'win32'

/**
 * On Windows, `npx` and `pnpm` are `.cmd` files that only a shell can start,
 * and Node joins the arguments of a shell child without quoting them.
 */
const argText = (arg: Arg): string =>
  isWindows() && /[\s"]/.test(arg.value) ? `"${arg.value.replace(/"/g, '\\"')}"` : arg.value

export const processArgs = (invocation: Invocation): { command: string; args: string[] } => ({
  command: argText(invocation.command),
  args: invocation.args.map(argText),
})

/**
 * Run a command and collect its output. Stdin is closed so a prompt (npx
 * offering to install a package) fails instead of waiting for input.
 */
export const runCapture =
  (timeoutMs = 60_000) =>
  (invocation: Invocation, cwd: string): Promise<RunResult> =>
    new Promise(resolve => {
      const { command, args } = processArgs(invocation)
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
