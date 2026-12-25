import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { checkBundle, formatBundleCheck, problemFromMessage } from './commands/check'
import type { BundleCheck } from './commands/check'
import { buildDeviceBundle } from './commands/sync'
import { buildProgram } from './index'

const location = (over: Record<string, unknown> = {}) => ({
  file: 'app/app.js',
  namespace: '',
  line: 3,
  column: 10,
  length: 5,
  lineText: 'const y = await Promise.resolve(1)',
  suggestion: '',
  ...over,
})

describe('problemFromMessage', () => {
  it('keeps the file and the line, and makes the column 1-based', () => {
    expect(problemFromMessage({ text: 'Top-level await', location: location() })).toEqual({
      message: 'Top-level await',
      file: 'app/app.js',
      line: 3,
      column: 11,
      length: 5,
    })
  })

  it('counts columns in UTF-16 code units, where esbuild counts UTF-8 bytes', () => {
    const lineText = 'const s = "😀é"; const b = 10n'
    const column = Buffer.byteLength(lineText.slice(0, lineText.indexOf('10n')))
    expect(
      problemFromMessage({ text: 'BigInt', location: location({ lineText, column, length: 3 }) }),
    ).toMatchObject({ column: lineText.indexOf('10n') + 1, length: 3 })
  })

  it('leaves the position out when there is none in a source file', () => {
    expect(problemFromMessage({ text: 'a', location: null })).toEqual({ message: 'a' })
    expect(problemFromMessage({ text: 'b', location: location({ file: '<stdin>' }) })).toEqual({
      message: 'b',
    })
    expect(problemFromMessage({ text: 'c', location: location({ file: '' }) })).toEqual({
      message: 'c',
    })
    expect(problemFromMessage({ text: 'd', location: location({ namespace: 'virtual' }) })).toEqual(
      { message: 'd' },
    )
  })

  it('writes paths with forward slashes', () => {
    expect(
      problemFromMessage({ text: 'x', location: location({ file: 'app\\screens\\a.js' }) }).file,
    ).toBe('app/screens/a.js')
  })
})

describe('checkBundle', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-check-'))
    fs.writeFileSync(
      path.join(dir, 'wear.config.json'),
      JSON.stringify({ appId: 'com.example.app', appName: 'App', appDir: 'app' }),
    )
    fs.mkdirSync(path.join(dir, 'app'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const write = (file: string, text: string): void => {
    fs.writeFileSync(path.join(dir, 'app', file), text)
  }
  const listing = (): string[] => fs.readdirSync(dir).sort()

  it('is clean for an app that builds, and writes nothing', () => {
    write('app.js', 'class A { constructor(a = 1, ...r) { this.r = [...r] } }\nconsole.log(A)\n')
    expect(checkBundle(dir)).toEqual({ errors: [], warnings: [] })
    expect(listing()).toEqual(['app', 'wear.config.json'])
  })

  it('reports a syntax error in an imported file at its position', () => {
    write('app.js', "import { x } from './other'\nconsole.log(x)\n")
    write('other.js', 'export const x = 1 +\n')
    expect(checkBundle(dir)).toEqual({
      errors: [
        { message: 'Unexpected end of file', file: 'app/other.js', line: 2, column: 1, length: 0 },
      ],
      warnings: [],
    })
  })

  it('reports syntax the target cannot express as an error, and a BigInt as a warning', () => {
    write('app.js', 'const y = await Promise.resolve(1)\n')
    const failed = checkBundle(dir)
    expect(failed.errors).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1, column: 11, length: 5 }),
    ])
    expect(failed.errors[0].message).toContain('Top-level await')
    write('app.js', 'const b = 10n\nconsole.log(b)\n')
    const built = checkBundle(dir)
    expect(built.errors).toEqual([])
    expect(built.warnings).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1, column: 11, length: 3 }),
    ])
    expect(built.warnings[0].message).toContain('Big integer literals')
  })

  it('reports a bundle that does not parse, at the source line in a development bundle', () => {
    write('app.js', "import { B } from './b'\nconsole.log(new B().f())\n")
    write(
      'b.js',
      'class A { get x() { return 0 } set x(v) {} }\nexport class B extends A {\n  f() {\n    super.x ||= 1\n    return super.x\n  }\n}\n',
    )
    const release = checkBundle(dir)
    expect(release.warnings).toEqual([])
    expect(release.errors).toEqual([
      {
        message: expect.stringMatching(
          /^The bundled script does not parse: .*super.*write super\.x = super\.x \|\| y\. \(line \d+ of the bundle before minifying, in app\/b\.js\)$/,
        ),
      },
    ])
    expect(checkBundle(dir, { dev: true }).errors).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^The bundled script does not parse: .*\|\| y\.$/),
        file: 'app/b.js',
        line: 4,
      }),
    ])
    expect(() => buildDeviceBundle(dir)).toThrow('The bundled script does not parse')
    expect(() => buildDeviceBundle(dir, { dev: true })).toThrow(/^app\/b\.js:4:\d+: The bundled/)
  })

  it('reports an unresolved import, and a missing entry without a position', () => {
    write('app.js', "import 'not-installed-package'\n")
    expect(checkBundle(dir).errors).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 1, column: 8 }),
    ])
    fs.rmSync(path.join(dir, 'app', 'app.js'))
    const missing = checkBundle(dir)
    expect(missing.errors).toHaveLength(1)
    expect(missing.errors[0]).toEqual({ message: expect.stringContaining('does not exist') })
  })

  it('gives an error of a stage that works on the bundle text no position', () => {
    const failure = Object.assign(new Error('Transform failed'), {
      errors: [{ text: 'class syntax', location: location({ file: '<stdin>' }) }],
      warnings: [],
    })
    const check = checkBundle(dir, {}, () => {
      throw failure
    })
    expect(check).toEqual({ errors: [{ message: 'class syntax' }], warnings: [] })
  })

  it('builds the development bundle with dev', () => {
    const seen: unknown[] = []
    checkBundle(dir, { dev: true }, (_, options) => {
      seen.push(options)
      return { code: '' }
    })
    expect(seen).toEqual([{ dev: true, engines: [], labels: {} }])
  })

  it('reports what the engines of the added platforms lack', () => {
    write(
      'app.js',
      'const re = /a/u\nconsole.log(re, [1].findLast(n => n))\nqueueMicrotask(() => {})\n',
    )
    // No platform, no engine to check against.
    expect(checkBundle(dir)).toEqual({ errors: [], warnings: [] })
    fs.mkdirSync(path.join(dir, 'platforms', 'watchos'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'platforms', 'wearos'))
    const check = checkBundle(dir)
    expect(check.errors).toEqual([])
    expect(check.warnings).toEqual([
      { message: expect.stringContaining('QuickJS (watchOS, Wear OS) has no queueMicrotask') },
    ])
    expect(checkBundle(dir, { dev: true }).warnings).toEqual([
      expect.objectContaining({ file: 'app/app.js', line: 3 }),
    ])
  })
})

describe('formatBundleCheck', () => {
  const check: BundleCheck = {
    errors: [
      { message: 'Unexpected end of file', file: 'app/a.js', line: 2, column: 1, length: 0 },
    ],
    warnings: [{ message: 'no position' }],
  }

  it('prints { errors, warnings } as one JSON line and exits 1 for an error', () => {
    const run = formatBundleCheck(check, { json: true })
    expect(run.lines).toHaveLength(1)
    expect(JSON.parse(run.lines[0])).toEqual(check)
    expect(run.exitCode).toBe(1)
  })

  it('exits 0 with warnings only', () => {
    const run = formatBundleCheck({ errors: [], warnings: check.warnings }, { json: true })
    expect(JSON.parse(run.lines[0])).toEqual({ errors: [], warnings: check.warnings })
    expect(run.exitCode).toBe(0)
  })

  it('prints one line per problem and a summary', () => {
    expect(formatBundleCheck(check).lines).toEqual([
      'app/a.js:2:1: error: Unexpected end of file',
      'warning: no position',
      'The bundle has 1 error and 1 warning; nothing was written.',
    ])
    expect(formatBundleCheck({ errors: [], warnings: [] }).lines).toEqual([
      'The bundle builds with 0 warnings; nothing was written.',
    ])
  })
})

describe('wear sync options', () => {
  it('registers --check and --json beside --dev', () => {
    const command = buildProgram(os.tmpdir()).commands.find(c => c.name() === 'sync')
    expect(command?.options.map(o => o.long)).toEqual(['--dev', '--check', '--json'])
  })

  it('refuses --json without --check, and a platform with --check', async () => {
    const run = (...args: string[]) =>
      buildProgram(os.tmpdir())
        .exitOverride()
        .parseAsync(['node', 'wear', 'sync', ...args])
    await expect(run('--json')).rejects.toThrow('--json needs --check')
    await expect(run('watchos', '--check')).rejects.toThrow('--check takes no platform')
  })
})
