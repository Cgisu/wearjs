/**
 * Getting a project to the point where the other commands work: creating an
 * app, installing the CLI, and the context keys that pick the welcome text of
 * the views. Data in, data out; `extension.ts` runs the results as tasks.
 */
import * as path from 'path'
import type { RunResult } from './devices'

export const CLI_PACKAGE = '@wearjs/cli'

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

/** Lockfiles, in the order they are looked for in one directory. */
export const LOCKFILES: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
]

const isInside = (dir: string, root: string): boolean => {
  const relative = path.relative(root, dir)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/** The package manager named by a `packageManager` field, such as `pnpm@10.12.4`. */
export const managerFromField = (value: unknown): PackageManager | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }
  const name = value.split('@')[0]
  return name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : undefined
}

export interface ManagerFiles {
  exists: (file: string) => boolean
  /** The parsed package.json of a directory, or undefined. */
  readPackageJson: (dir: string) => Record<string, unknown> | undefined
}

/**
 * The package manager a project uses. From the project directory up to the
 * workspace folder (a monorepo keeps one lockfile at its root), the first
 * directory with a `packageManager` field or a lockfile decides; npm when
 * none does.
 */
export const detectPackageManager = (
  projectDir: string,
  workspaceRoot: string,
  files: ManagerFiles,
): { manager: PackageManager; dir?: string } => {
  for (let dir = projectDir; isInside(dir, workspaceRoot); dir = path.dirname(dir)) {
    const field = managerFromField(files.readPackageJson(dir)?.packageManager)
    if (field) {
      return { manager: field, dir }
    }
    const lock = LOCKFILES.find(([file]) => files.exists(path.join(dir, file)))
    if (lock) {
      return { manager: lock[1], dir }
    }
    if (path.dirname(dir) === dir) {
      break
    }
  }
  return { manager: 'npm' }
}

/** A program and its arguments, run as a task. */
export interface CommandLine {
  command: string
  args: string[]
}

/**
 * The command that adds the CLI as a development dependency of the project.
 * pnpm refuses to add to a workspace root without `--workspace-root`.
 */
export const installCliCommand = (
  manager: PackageManager,
  options: { pnpmWorkspaceRoot?: boolean } = {},
): CommandLine => {
  switch (manager) {
    case 'pnpm':
      return {
        command: 'pnpm',
        args: [
          'add',
          '--save-dev',
          ...(options.pnpmWorkspaceRoot ? ['--workspace-root'] : []),
          CLI_PACKAGE,
        ],
      }
    case 'yarn':
      return { command: 'yarn', args: ['add', '--dev', CLI_PACKAGE] }
    case 'bun':
      return { command: 'bun', args: ['add', '--dev', CLI_PACKAGE] }
    case 'npm':
      return { command: 'npm', args: ['install', '--save-dev', CLI_PACKAGE] }
  }
}

/** `npm create wear@latest <name>`: the create-wear package, run in the parent folder. */
export const createAppCommand = (name: string): CommandLine => ({
  command: 'npm',
  args: ['create', 'wear@latest', name],
})

/**
 * Why a folder name cannot be used for a new app, or undefined when it can.
 * create-wear needs a new or empty directory; `isUsable` checks the disk.
 */
export const appNameProblem = (
  name: string,
  isUsable: (name: string) => boolean,
): string | undefined => {
  const trimmed = name.trim()
  if (trimmed === '') {
    return 'Enter a folder name.'
  }
  if (trimmed !== name) {
    return 'The name cannot start or end with a space.'
  }
  if (/[\\/]/.test(name) || name === '.' || name === '..') {
    return 'Enter a folder name, not a path.'
  }
  if (name.startsWith('-')) {
    return 'The name cannot start with a dash.'
  }
  // Also what makes the name safe to type into a terminal (see extension.ts).
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    return 'Use letters, digits, dots, dashes and underscores.'
  }
  if (!isUsable(name)) {
    return 'A file or a folder that is not empty has this name. Choose a new name.'
  }
  return undefined
}

/** What `wear --version` showed about the CLI. */
export type CliProbe =
  { state: 'unknown' } | { state: 'missing' } | { state: 'ok'; version?: string }

/**
 * The CLI counts as missing when its command does not start, or exits with an
 * error: with the default `npx --no -- wear`, npx starts and exits with 1
 * when the package is not installed ("could not determine executable to
 * run"). A run that timed out tells nothing.
 */
export const classifyProbe = (
  result: RunResult,
  parseVersion: (out: string) => string | undefined,
): CliProbe => {
  if (result.error !== undefined) {
    return result.error.startsWith('timed out') ? { state: 'unknown' } : { state: 'missing' }
  }
  if (result.code !== 0) {
    return { state: 'missing' }
  }
  return { state: 'ok', version: parseVersion(result.stdout) }
}

/**
 * The value of the `wear.state` context key, which the welcome views and the
 * view contents follow:
 *
 * - `searching`: before the first decision (nothing is shown, so nothing flashes);
 * - `noProject`: no `wear.config.json` in the workspace;
 * - `noCli`: a project, and the CLI command does not start in it;
 * - `ready`: a project, and the CLI started or has not been checked yet.
 */
export type WorkspaceState = 'searching' | 'noProject' | 'noCli' | 'ready'

export const STATE_CONTEXT = 'wear.state'

export const workspaceState = (project: boolean | undefined, probe: CliProbe): WorkspaceState => {
  if (project === undefined) {
    return 'searching'
  }
  if (!project) {
    return 'noProject'
  }
  return probe.state === 'missing' ? 'noCli' : 'ready'
}

/** The views show their own items only when ready; otherwise the welcome text. */
export const showsItems = (state: WorkspaceState): boolean => state === 'ready'
