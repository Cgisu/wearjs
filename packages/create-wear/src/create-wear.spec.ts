import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { buildSync } from 'esbuild'
import * as ts from 'typescript'
import { resolveAppEntry, validateConfig } from '@wearjs/cli'
import { typecheckProject } from '../../cli/test/typecheck'
import {
  FLAGS,
  USAGE,
  appIdFrom,
  appNameFrom,
  createProject,
  main,
  nextSteps,
  parseArguments,
} from './index'

const REPO = path.resolve(__dirname, '../../..')
const SLOW = 90_000

const scratch: string[] = []
const makeDir = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'create-wear-')))
  scratch.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratch) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, 'utf8'))

/** The `@wearjs` packages a file imports. */
const importsOf = (file: string): string[] => {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const found = new Set<string>()
  source.forEachChild(node => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const name = node.moduleSpecifier.text.split('/').slice(0, 2).join('/')
      if (name.startsWith('@wearjs/')) {
        found.add(name)
      }
    }
  })
  return [...found].sort()
}

describe('the command line', () => {
  it('takes one directory and the three flags', () => {
    expect(parseArguments(['my-app'])).toEqual({
      kind: 'create',
      options: { directory: 'my-app', appName: undefined, appId: undefined, javascript: undefined },
    })
    expect(
      parseArguments([
        '--app-name',
        'Run Tracker',
        'my-app',
        '--app-id',
        'com.acme.run',
        '--javascript',
      ]),
    ).toEqual({
      kind: 'create',
      options: {
        directory: 'my-app',
        appName: 'Run Tracker',
        appId: 'com.acme.run',
        javascript: true,
      },
    })
    expect(parseArguments(['--help'])).toEqual({ kind: 'help' })
    expect(parseArguments(['-h', 'x'])).toEqual({ kind: 'help' })
  })

  it('lists exactly the flags it accepts', () => {
    for (const flag of FLAGS) {
      expect(USAGE).toContain(flag)
    }
    expect(USAGE.match(/--[a-z-]+/g)!.sort()).toEqual([...FLAGS].sort())
  })

  it('requires the directory and names the usage', () => {
    expect(() => parseArguments([])).toThrow(
      /The directory argument is required.*Usage: create-wear/s,
    )
    expect(() => parseArguments(['--javascript'])).toThrow(/directory argument is required/)
  })

  it('refuses a second directory, an unknown flag and an empty value', () => {
    expect(() => parseArguments(['a', 'b'])).toThrow(/Expected one directory, got 2: a b/)
    expect(() => parseArguments(['a', '--typescript'])).toThrow(/Unknown option '--typescript'/)
    expect(() => parseArguments(['a', '--app-id'])).toThrow(/--app-id/)
    expect(() => parseArguments(['a', '--app-name', ' '])).toThrow(/--app-name needs a value/)
  })
})

describe('names derived from the directory', () => {
  it('makes an app name, an id and a valid config from it', () => {
    expect(appNameFrom('my-watch_app')).toBe('My Watch App')
    expect(appNameFrom('---')).toBe('Watch App')
    expect(appIdFrom('my-watch_app')).toBe('com.example.mywatchapp')
    expect(appIdFrom('2fast')).toBe('com.example.app2fast')
    expect(appIdFrom('---')).toBe('com.example.app')
    for (const name of ['my-watch_app', '2fast', '---', 'Ünïcode', 'a']) {
      expect(() =>
        validateConfig({ appId: appIdFrom(name), appName: appNameFrom(name), appDir: 'app' }),
      ).not.toThrow()
    }
  })
})

describe('creating a project', () => {
  it('writes a complete TypeScript project', () => {
    const cwd = makeDir()
    const result = createProject({ directory: 'my-app', cwd })
    const dir = path.join(cwd, 'my-app')
    expect(result).toMatchObject({
      projectDir: dir,
      appName: 'My App',
      appId: 'com.example.myapp',
      packageName: 'my-app',
      typescript: true,
    })
    expect(result.files.sort()).toEqual(
      [
        '.gitignore',
        'README.md',
        'app/app.ts',
        'package.json',
        'tsconfig.json',
        'wear.config.json',
      ].sort(),
    )
    expect(fs.readdirSync(dir).sort()).toEqual(
      [
        '.gitignore',
        'README.md',
        'app',
        'package.json',
        'tsconfig.json',
        'wear.config.json',
      ].sort(),
    )
    expect(readJson(path.join(dir, 'wear.config.json'))).toMatchObject({
      appId: 'com.example.myapp',
      appName: 'My App',
      appDir: 'app',
    })
    const manifest = readJson(path.join(dir, 'package.json'))
    expect(manifest).toMatchObject({ name: 'my-app', private: true })
    expect(manifest.scripts).toEqual({
      dev: 'wear dev',
      sync: 'wear sync',
      typecheck: 'tsc --noEmit',
    })
    expect(Object.keys(manifest.devDependencies).sort()).toEqual(['@wearjs/cli', 'typescript'])
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('node_modules/')
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8')
    expect(readme).toContain('# My App')
    expect(readme).toContain('npm run typecheck')
    expect(resolveAppEntry(dir)).toBe(path.join(dir, 'app/app.ts'))
  })

  it('writes a JavaScript project with --javascript: no TypeScript anywhere', () => {
    const cwd = makeDir()
    const result = createProject({
      directory: 'plain',
      cwd,
      javascript: true,
      appName: 'Plain Watch',
      appId: 'com.acme.plain',
    })
    const dir = path.join(cwd, 'plain')
    expect(result.typescript).toBe(false)
    expect(result.files.sort()).toEqual(
      ['.gitignore', 'README.md', 'app/app.js', 'package.json', 'wear.config.json'].sort(),
    )
    const manifest = readJson(path.join(dir, 'package.json'))
    expect(manifest.scripts).toEqual({ dev: 'wear dev', sync: 'wear sync' })
    expect(JSON.stringify(manifest)).not.toContain('typescript')
    expect(fs.existsSync(path.join(dir, 'tsconfig.json'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'README.md'), 'utf8')).not.toContain('typecheck')
    expect(readJson(path.join(dir, 'wear.config.json'))).toMatchObject({
      appId: 'com.acme.plain',
      appName: 'Plain Watch',
    })
  })

  it('lists exactly the packages the starter imports, and the peers of @wearjs/ui', () => {
    const cwd = makeDir()
    createProject({ directory: 'deps', cwd })
    const dir = path.join(cwd, 'deps')
    const manifest = readJson(path.join(dir, 'package.json'))
    const ui = readJson(path.join(REPO, 'packages/ui/package.json'))
    const wanted = [
      ...new Set([...importsOf(path.join(dir, 'app/app.ts')), ...Object.keys(ui.peerDependencies)]),
    ]
    expect(Object.keys(manifest.dependencies).sort()).toEqual(wanted.sort())
    for (const name of [...Object.keys(manifest.dependencies), '@wearjs/cli']) {
      const own = readJson(
        path.join(REPO, 'packages', name.replace('@wearjs/', ''), 'package.json'),
      )
      expect({
        name,
        range: { ...manifest.dependencies, ...manifest.devDependencies }[name],
      }).toEqual({
        name,
        range: `^${own.version}`,
      })
    }
  })

  it('accepts a directory that exists and is empty, and the current directory', () => {
    const cwd = makeDir()
    fs.mkdirSync(path.join(cwd, 'empty'))
    expect(createProject({ directory: 'empty', cwd }).files).toContain('package.json')
    const here = makeDir()
    const result = createProject({ directory: '.', cwd: here })
    expect(result.packageName).toBe(packageNameOf(here))
    expect(fs.existsSync(path.join(here, 'wear.config.json'))).toBe(true)
  })

  it('creates nested directories', () => {
    const cwd = makeDir()
    createProject({ directory: 'apps/watch', cwd })
    expect(fs.existsSync(path.join(cwd, 'apps/watch/wear.config.json'))).toBe(true)
  })

  it('refuses a directory that is not empty and leaves it as it was', () => {
    const cwd = makeDir()
    fs.mkdirSync(path.join(cwd, 'full'))
    fs.writeFileSync(path.join(cwd, 'full/keep.txt'), 'mine')
    expect(() => createProject({ directory: 'full', cwd })).toThrow(
      'The directory "full" is not empty. Choose a new or empty directory.',
    )
    expect(fs.readdirSync(path.join(cwd, 'full'))).toEqual(['keep.txt'])
  })

  it('refuses a path that is a file', () => {
    const cwd = makeDir()
    fs.writeFileSync(path.join(cwd, 'file'), '')
    expect(() => createProject({ directory: 'file', cwd })).toThrow(/is not a directory/)
  })

  it('refuses an invalid app id before it creates anything', () => {
    const cwd = makeDir()
    expect(() => createProject({ directory: 'bad', cwd, appId: 'nope' })).toThrow(/reverse-DNS/)
    expect(fs.readdirSync(cwd)).toEqual([])
  })

  it('prints the next steps', () => {
    const cwd = makeDir()
    const ts = createProject({ directory: 'my-app', cwd })
    expect(nextSteps(ts)).toEqual([
      `Created My App (com.example.myapp) in ${path.join(cwd, 'my-app')}`,
      '',
      'Next steps:',
      '  cd my-app',
      '  npm install',
      '  npm run dev             # preview in a browser',
      '  npx wear add watchos    # or: npx wear add wearos',
      '  npm run sync            # bundle the app into the added platforms',
      '  npm run typecheck       # check the types',
    ])
    const js = createProject({ directory: 'plain', cwd, javascript: true })
    expect(nextSteps(js).join('\n')).not.toContain('typecheck')
  })

  it(
    'creates a TypeScript starter that type-checks against the workspace packages',
    () => {
      const cwd = makeDir()
      createProject({ directory: 'checked', cwd })
      expect(typecheckProject(path.join(cwd, 'checked'))).toEqual([])
    },
    SLOW,
  )
})

const packageNameOf = (dir: string): string =>
  path
    .basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

describe('main', () => {
  const run = async (args: string[], cwd: string) => {
    const out: string[] = []
    const err: string[] = []
    const code = await main(args, { out: l => out.push(l), err: l => err.push(l), cwd })
    return { code, out, err }
  }

  it('creates the project and prints the steps', async () => {
    const cwd = makeDir()
    const { code, out, err } = await run(['my-app', '--app-name', 'Run'], cwd)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(out[0]).toContain('Created Run (com.example.myapp)')
    expect(out).toContain('  cd my-app')
  })

  it('prints the usage for --help and creates nothing', async () => {
    const cwd = makeDir()
    const { code, out } = await run(['--help'], cwd)
    expect(code).toBe(0)
    expect(out.join('\n')).toBe(USAGE)
    expect(fs.readdirSync(cwd)).toEqual([])
  })

  it('reports a refusal on the error stream with exit code 1', async () => {
    const cwd = makeDir()
    const missing = await run([], cwd)
    expect(missing.code).toBe(1)
    expect(missing.out).toEqual([])
    expect(missing.err[0]).toMatch(/^create-wear: The directory argument is required/)
  })
})

describe('the bin', () => {
  // The bin loads `dist/`, which does not exist before a build, and the CLI's
  // entry point needs the built preview package. The test bundles the sources
  // into a temporary package with the real bin file, and gives the bundle the
  // two parts of the CLI that `create-wear` imports instead of its entry point,
  // so it runs on a checkout that was never built.
  const installed = (): string => {
    const pkg = makeDir()
    fs.mkdirSync(path.join(pkg, 'bin'))
    fs.copyFileSync(
      path.join(__dirname, '../bin/create-wear.js'),
      path.join(pkg, 'bin/create-wear.js'),
    )
    const cli = path.join(REPO, 'packages/cli/src')
    const shim = path.join(pkg, 'cli-parts.ts')
    fs.writeFileSync(
      shim,
      [
        `export { initProject, packageNameFrom } from ${JSON.stringify(path.join(cli, 'commands/init'))}`,
        `export { validateConfig } from ${JSON.stringify(path.join(cli, 'config'))}`,
        '',
      ].join('\n'),
    )
    buildSync({
      entryPoints: [path.join(__dirname, 'index.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      outfile: path.join(pkg, 'dist/index.js'),
      alias: { '@wearjs/cli': shim },
      logLevel: 'silent',
    })
    return pkg
  }
  const node = (pkg: string, args: string[], cwd: string) =>
    spawnSync(process.execPath, [path.join(pkg, 'bin/create-wear.js'), ...args], {
      cwd,
      encoding: 'utf8',
    })

  it('creates a project in the working directory and exits 0', () => {
    const pkg = installed()
    const cwd = makeDir()
    const result = node(pkg, ['my-app', '--app-id', 'com.acme.myapp'], cwd)
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Next steps:')
    expect(result.stdout).toContain('  cd my-app')
    expect(readJson(path.join(cwd, 'my-app/wear.config.json')).appId).toBe('com.acme.myapp')
    expect(fs.existsSync(path.join(cwd, 'my-app/app/app.ts'))).toBe(true)
  })

  it('exits 1 with the message on stderr when the directory is missing or not empty', () => {
    const pkg = installed()
    const cwd = makeDir()
    const missing = node(pkg, [], cwd)
    expect(missing.status).toBe(1)
    expect(missing.stdout).toBe('')
    expect(missing.stderr).toContain('create-wear: The directory argument is required')
    fs.mkdirSync(path.join(cwd, 'full'))
    fs.writeFileSync(path.join(cwd, 'full/x'), '')
    const full = node(pkg, ['full'], cwd)
    expect(full.status).toBe(1)
    expect(full.stderr).toContain('is not empty')
  })
})
