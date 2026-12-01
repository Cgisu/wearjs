import { spawn } from 'child_process'
import type { ChildProcess, SpawnOptions } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'

/**
 * Open a project file in the developer's editor for `wear dev`. The request
 * carries a file and a position and nothing else: the executable and its
 * options come from the developer's own settings, and no shell is involved.
 */

export const MIN_LAUNCH_GAP_MS = 500

export const NO_EDITOR_MESSAGE =
  'No editor is configured. Start wear dev with --editor <command>, or set WEAR_EDITOR (for example WEAR_EDITOR=code).'

/** Launches that need a terminal are not started from a server. */
const TERMINAL_EDITORS = new Set(['vi', 'vim', 'nvim', 'emacs', 'nano', 'hx', 'helix', 'micro'])

type Form = 'goto' | 'colon' | 'jetbrains'

/** How each known editor takes a position; any other editor gets the plain file. */
export const EDITOR_FORMS: Readonly<Record<string, Form>> = {
  code: 'goto',
  'code-insiders': 'goto',
  codium: 'goto',
  cursor: 'goto',
  windsurf: 'goto',
  zed: 'colon',
  subl: 'colon',
  webstorm: 'jetbrains',
  idea: 'jetbrains',
}

/** Split a command into an executable and arguments; quotes group, nothing else is expanded. */
export function splitCommand(text: string): string[] {
  const parts: string[] = []
  let current = ''
  let started = false
  let quote: '"' | "'" | undefined
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === quote) {
        quote = undefined
      } else if (char === '\\' && quote === '"' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        current += text[++i]
      } else {
        current += char
      }
    } else if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (char === '\\' && text[i + 1] === ' ') {
      current += ' '
      i++
    } else if (/\s/.test(char)) {
      if (started || current !== '') {
        parts.push(current)
        current = ''
        started = false
      }
    } else {
      current += char
    }
  }
  if (started || current !== '') {
    parts.push(current)
  }
  return parts
}

/** The name an executable goes by in the table: no directory, no Windows suffix, lower case. */
export const editorName = (executable: string): string =>
  path
    .basename(executable.replace(/\\/g, '/'))
    .replace(/\.(exe|cmd|bat)$/i, '')
    .toLowerCase()

export interface EditorCommand {
  executable: string
  args: string[]
}

/** Arguments that open `file` at a position, in the form the editor understands. */
export function editorCommand(
  command: readonly string[],
  file: string,
  line: number,
  column: number,
): EditorCommand | { terminal: string } {
  const [executable, ...own] = command
  const name = editorName(executable)
  if (TERMINAL_EDITORS.has(name)) {
    return { terminal: name }
  }
  switch (EDITOR_FORMS[name]) {
    case 'goto':
      return { executable, args: [...own, '--goto', `${file}:${line}:${column}`] }
    case 'colon':
      return { executable, args: [...own, `${file}:${line}:${column}`] }
    case 'jetbrains':
      return {
        executable,
        args: [...own, '--line', String(line), '--column', String(column), file],
      }
    default:
      return { executable, args: [...own, file] }
  }
}

/** Whether `name` is an executable on PATH. */
export function isOnPath(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): boolean {
  const directories = (env.PATH ?? '').split(path.delimiter).filter(Boolean)
  const suffixes = platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : ['']
  for (const directory of directories) {
    for (const suffix of suffixes) {
      try {
        const file = path.join(directory, name + suffix)
        if (fs.statSync(file).isFile()) {
          fs.accessSync(file, fs.constants.X_OK)
          return true
        }
      } catch {
        // Not here.
      }
    }
  }
  return false
}

export type EditorChoice = { command: string[]; origin: string } | { message: string }

export interface ChooseOptions {
  /** The `--editor` option. */
  flag?: string
  env?: NodeJS.ProcessEnv
  onPath?: (name: string) => boolean
}

const terminalMessage = (name: string): string =>
  `"${name}" runs in a terminal and is not launched from the dev server. Set --editor or WEAR_EDITOR to an editor with a window, for example code.`

/**
 * The editor to use, in order: `--editor`, `WEAR_EDITOR`, `VISUAL`, `EDITOR`,
 * then `code` when it is on PATH. A terminal editor named by VISUAL or EDITOR
 * (which are usually set for the shell, not for this) is skipped; one named by
 * `--editor` or `WEAR_EDITOR` is answered with a message.
 */
export function chooseEditor(options: ChooseOptions = {}): EditorChoice {
  const env = options.env ?? process.env
  const onPath = options.onPath ?? (name => isOnPath(name, env))
  const sources: [string, string | undefined, boolean][] = [
    ['--editor', options.flag, true],
    ['WEAR_EDITOR', env.WEAR_EDITOR, true],
    ['VISUAL', env.VISUAL, false],
    ['EDITOR', env.EDITOR, false],
  ]
  let skipped: string | undefined
  for (const [origin, value, explicit] of sources) {
    const command = value === undefined ? [] : splitCommand(value)
    if (command.length === 0) {
      continue
    }
    const name = editorName(command[0])
    if (TERMINAL_EDITORS.has(name)) {
      if (explicit) {
        return { message: terminalMessage(name) }
      }
      skipped ??= name
      continue
    }
    return { command, origin }
  }
  if (onPath('code')) {
    return { command: ['code'], origin: 'PATH' }
  }
  return {
    message:
      skipped === undefined
        ? NO_EDITOR_MESSAGE
        : `${NO_EDITOR_MESSAGE} ${terminalMessage(skipped)}`,
  }
}

/**
 * The file a request names, inside the project and as a regular file; `undefined`
 * for anything else (absolute paths, `..`, a link that leaves the project, a
 * directory, a file that does not exist).
 */
export function resolveProjectFile(projectDir: string, file: unknown): string | undefined {
  if (typeof file !== 'string' || file === '' || file.length > 1024 || file.includes('\0')) {
    return undefined
  }
  if (path.isAbsolute(file) || /^[A-Za-z]:/.test(file) || file.split(/[\\/]/).includes('..')) {
    return undefined
  }
  try {
    const root = fs.realpathSync(projectDir)
    const real = fs.realpathSync(path.resolve(root, file))
    const relative = path.relative(root, real)
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      return undefined
    }
    return fs.statSync(real).isFile() ? real : undefined
  } catch {
    return undefined
  }
}

export interface LaunchOptions {
  projectDir: string
  /** The `--editor` option. */
  editor?: string
  env?: NodeJS.ProcessEnv
  onPath?: (name: string) => boolean
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess
  now?: () => number
  /** Terminal output, used once for a launch that fails to start. */
  log: (line: string) => void
}

export interface LaunchResult {
  status: 204 | 429 | 501
  message?: string
}

export interface EditorLauncher {
  /** `file` must already be a real path inside the project (see `resolveProjectFile`). */
  open(file: string, line: number, column: number): LaunchResult
}

export function createEditorLauncher(options: LaunchOptions): EditorLauncher {
  const start =
    options.spawn ?? ((command, args, spawnOptions) => spawn(command, args, spawnOptions))
  const now = options.now ?? Date.now
  let lastLaunch = -Infinity
  let reported = false
  return {
    open(file, line, column) {
      const choice = chooseEditor({
        flag: options.editor,
        env: options.env,
        onPath: options.onPath,
      })
      if ('message' in choice) {
        return { status: 501, message: choice.message }
      }
      const command = editorCommand(choice.command, file, line, column)
      if ('terminal' in command) {
        return { status: 501, message: terminalMessage(command.terminal) }
      }
      const at = now()
      if (at - lastLaunch < MIN_LAUNCH_GAP_MS) {
        return { status: 429 }
      }
      lastLaunch = at
      const failed = (detail: string): void => {
        if (!reported) {
          reported = true
          options.log(
            `could not start the editor "${command.executable}" (${detail}). Check --editor or WEAR_EDITOR.`,
          )
        }
      }
      try {
        const child = start(command.executable, command.args, {
          cwd: options.projectDir,
          stdio: 'ignore',
          detached: true,
          shell: false,
        })
        child.on('error', error => failed((error as NodeJS.ErrnoException).code ?? error.message))
        child.unref()
      } catch (error) {
        failed((error as NodeJS.ErrnoException).code ?? (error as Error).message)
      }
      return { status: 204 }
    },
  }
}
