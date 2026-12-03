import * as vscode from 'vscode'
import { buildInvocation } from './cli'
import type { Arg, Subcommand } from './cli'
import type { CommandLine } from './setup'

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

/** Words that every shell passes on unchanged; anything else is strongly quoted. */
const PLAIN_WORD = /^[\w@./:=-]+$/

/**
 * A task that runs a program other than the CLI (a package manager), named
 * `wear: <label>`, with the same definition type as the CLI's tasks.
 */
export const createShellTask = (
  scope: vscode.WorkspaceFolder | vscode.TaskScope,
  cwd: string,
  label: string,
  line: CommandLine,
): vscode.Task =>
  new vscode.Task(
    { type: TASK_TYPE, command: label },
    scope,
    `wear: ${label}`,
    TASK_TYPE,
    new vscode.ShellExecution(
      line.command,
      line.args.map(value => toShellArg({ value, strong: !PLAIN_WORD.test(value) })),
      { cwd },
    ),
  )
