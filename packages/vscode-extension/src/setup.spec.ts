import * as path from 'path'
import {
  appNameProblem,
  classifyProbe,
  createAppCommand,
  detectPackageManager,
  installCliCommand,
  managerFromField,
  showsItems,
  workspaceState,
} from './setup'
import { parseVersion } from './platformstate'

const files = (existing: string[], packageJsons: Record<string, Record<string, unknown>> = {}) => ({
  exists: (file: string) => existing.includes(file),
  readPackageJson: (dir: string) => packageJsons[dir],
})

describe('detectPackageManager', () => {
  const app = path.join('/ws', 'apps', 'watch')

  it('finds the lockfile in the project', () => {
    expect(detectPackageManager(app, '/ws', files([path.join(app, 'yarn.lock')])).manager).toBe(
      'yarn',
    )
    expect(
      detectPackageManager(app, '/ws', files([path.join(app, 'package-lock.json')])).manager,
    ).toBe('npm')
    expect(detectPackageManager(app, '/ws', files([path.join(app, 'bun.lockb')])).manager).toBe(
      'bun',
    )
  })

  it('walks up to the lockfile of a monorepo root', () => {
    expect(detectPackageManager(app, '/ws', files(['/ws/pnpm-lock.yaml']))).toEqual({
      manager: 'pnpm',
      dir: '/ws',
    })
  })

  it('stops at the workspace folder', () => {
    expect(detectPackageManager(app, '/ws/apps', files(['/ws/pnpm-lock.yaml']))).toEqual({
      manager: 'npm',
    })
  })

  it('prefers the packageManager field of the nearest package.json', () => {
    expect(
      detectPackageManager(
        app,
        '/ws',
        files([path.join(app, 'package-lock.json')], { [app]: { packageManager: 'pnpm@10.12.4' } }),
      ).manager,
    ).toBe('pnpm')
    expect(managerFromField('yarn@4.0.0')).toBe('yarn')
    expect(managerFromField('deno@2')).toBeUndefined()
    expect(managerFromField(3)).toBeUndefined()
  })

  it('defaults to npm', () => {
    expect(detectPackageManager(app, '/ws', files([])).manager).toBe('npm')
  })
})

describe('installCliCommand', () => {
  it('adds the CLI as a development dependency with each manager', () => {
    expect(installCliCommand('npm')).toEqual({
      command: 'npm',
      args: ['install', '--save-dev', '@wearjs/cli'],
    })
    expect(installCliCommand('pnpm')).toEqual({
      command: 'pnpm',
      args: ['add', '--save-dev', '@wearjs/cli'],
    })
    expect(installCliCommand('pnpm', { pnpmWorkspaceRoot: true }).args).toEqual([
      'add',
      '--save-dev',
      '--workspace-root',
      '@wearjs/cli',
    ])
    expect(installCliCommand('yarn').args).toEqual(['add', '--dev', '@wearjs/cli'])
    expect(installCliCommand('bun').args).toEqual(['add', '--dev', '@wearjs/cli'])
  })
})

describe('create app', () => {
  it('runs create-wear through npm create', () => {
    expect(createAppCommand('my app')).toEqual({
      command: 'npm',
      args: ['create', 'wear@latest', 'my app'],
    })
  })

  it('accepts a new folder name and says what is wrong with others', () => {
    const free = (): boolean => true
    expect(appNameProblem('my-watch-app', free)).toBeUndefined()
    expect(appNameProblem('', free)).toBe('Enter a folder name.')
    expect(appNameProblem(' a', free)).toBe('The name cannot start or end with a space.')
    expect(appNameProblem('a/b', free)).toBe('Enter a folder name, not a path.')
    for (const name of ['my app', 'a;b', '$(x)', "it's", 'ü']) {
      expect(appNameProblem(name, free)).toBe('Use letters, digits, dots, dashes and underscores.')
    }
    expect(appNameProblem('Watch_App.2', free)).toBeUndefined()
    expect(appNameProblem('..', free)).toBe('Enter a folder name, not a path.')
    expect(appNameProblem('--help', free)).toBe('The name cannot start with a dash.')
    expect(appNameProblem('taken', () => false)).toBe(
      'A file or a folder that is not empty has this name. Choose a new name.',
    )
  })
})

describe('classifyProbe', () => {
  it('reads the version when the CLI starts', () => {
    expect(classifyProbe({ code: 0, stdout: '0.1.0-alpha.1\n', stderr: '' }, parseVersion)).toEqual(
      {
        state: 'ok',
        version: '0.1.0-alpha.1',
      },
    )
  })

  it('counts a command that does not start, or exits with an error, as missing', () => {
    // npx --no -- wear in a folder without the CLI.
    expect(
      classifyProbe(
        { code: 1, stdout: '', stderr: 'npm error could not determine executable to run\n' },
        parseVersion,
      ),
    ).toEqual({ state: 'missing' })
    // A cliCommand setting that names a program that is not installed.
    expect(
      classifyProbe({ code: null, stdout: '', stderr: '', error: 'ENOENT' }, parseVersion),
    ).toEqual({ state: 'missing' })
  })

  it('tells nothing after a timeout', () => {
    expect(
      classifyProbe(
        { code: null, stdout: '', stderr: '', error: 'timed out after 60 s' },
        parseVersion,
      ),
    ).toEqual({ state: 'unknown' })
  })
})

describe('workspaceState', () => {
  it('decides the welcome text of the views', () => {
    expect(workspaceState(undefined, { state: 'unknown' })).toBe('searching')
    expect(workspaceState(false, { state: 'missing' })).toBe('noProject')
    expect(workspaceState(true, { state: 'missing' })).toBe('noCli')
    expect(workspaceState(true, { state: 'unknown' })).toBe('ready')
    expect(workspaceState(true, { state: 'ok' })).toBe('ready')
  })

  it('shows the items of the views only when ready', () => {
    expect(
      ['searching', 'noProject', 'noCli', 'ready'].filter(s => showsItems(s as never)),
    ).toEqual(['ready'])
  })
})
