import * as vscode from 'vscode'
import { buildInvocation } from './cli'
import type { Arg, Subcommand } from './cli'

/** The task type declared under `contributes.taskDefinitions`. */
export const TASK_TYPE = 'wear'

export const toShellArg = (arg: Arg): string | vscode.ShellQuotedString =>
  arg.strong ? { value: arg.value, quoting: vscode.ShellQuoting.Strong } : arg.value

/**
 * A task that runs one wear command in the project directory. Each argument is
 * a separate `ShellExecution` argument, and data (device names, the setting's
 * tokens) is strongly quoted, so nothing is interpolated into a command string
 * (ShellExecution: code.visualstudio.com/api/references/vscode-api#ShellExecution).
 */
export const createWearTask = (
  folder: vscode.WorkspaceFolder,
  projectDir: string,
  cliSetting: string,
  subcommand: Subcommand,
): vscode.Task => {
  const invocation = buildInvocation(cliSetting, subcommand)
  return new vscode.Task(
    { type: TASK_TYPE, command: subcommand.label },
    folder,
    `wear: ${subcommand.label}`,
    TASK_TYPE,
    new vscode.ShellExecution(toShellArg(invocation.command), invocation.args.map(toShellArg), {
      cwd: projectDir,
    }),
  )
}
