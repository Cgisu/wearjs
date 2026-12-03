import * as path from 'path'
import {
  bundleDiagnostics,
  isAppSource,
  parseBundleCheck,
  readAppDir,
  SOURCE_EXTENSIONS,
} from './bundlecheck'
import type { RunResult } from './devices'

const ok = (value: unknown, code = 0): RunResult => ({
  code,
  stdout: JSON.stringify(value),
  stderr: '',
})

const ERROR = {
  message: 'Unexpected end of file',
  file: 'app/other.js',
  line: 2,
  column: 1,
  length: 0,
}
const WARNING = {
  message: 'Big integer literals are not available in the configured target environment',
  file: 'app/app.js',
  line: 1,
  column: 11,
  length: 3,
}

describe('parseBundleCheck', () => {
  it('reads errors and warnings at exit code 1, which an error gives', () => {
    expect(parseBundleCheck(ok({ errors: [ERROR], warnings: [WARNING] }, 1))).toEqual({
      ok: true,
      errors: [ERROR],
      warnings: [WARNING],
    })
    expect(parseBundleCheck(ok({ errors: [], warnings: [] }))).toEqual({
      ok: true,
      errors: [],
      warnings: [],
    })
  })

  it('reports an older CLI without --check, and another shape, as one message', () => {
    expect(
      parseBundleCheck({ code: 1, stdout: '', stderr: "error: unknown option '--check'" }),
    ).toEqual({
      ok: false,
      message: "wear sync --check --json exited with code 1: error: unknown option '--check'",
    })
    expect(parseBundleCheck(ok({ errors: [] }))).toEqual({
      ok: false,
      message: 'wear sync --check --json did not print { errors, warnings }.',
    })
    expect(parseBundleCheck(ok({ errors: [{ line: 1 }], warnings: [] })).ok).toBe(false)
    expect(parseBundleCheck(ok({ errors: [{ message: 'x', line: '1' }], warnings: [] })).ok).toBe(
      false,
    )
  })
})

describe('bundleDiagnostics', () => {
  const project = path.resolve('/ws/watch')

  it('places each problem at its file, with 0-based positions', () => {
    const placed = bundleDiagnostics({ errors: [ERROR], warnings: [WARNING] }, project)
    expect([...placed.files.keys()]).toEqual([
      path.join(project, 'app', 'other.js'),
      path.join(project, 'app', 'app.js'),
    ])
    expect(placed.files.get(path.join(project, 'app', 'other.js'))).toEqual([
      {
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
        severity: 'error',
        message: 'Unexpected end of file',
      },
    ])
    expect(placed.files.get(path.join(project, 'app', 'app.js'))?.[0]).toMatchObject({
      range: { start: { line: 0, character: 10 }, end: { line: 0, character: 13 } },
      severity: 'warning',
    })
    expect(placed.unplaced).toEqual([])
  })

  it('keeps several problems of one file together', () => {
    const placed = bundleDiagnostics(
      { errors: [ERROR, { ...ERROR, line: 5 }], warnings: [] },
      project,
    )
    expect(placed.files.get(path.join(project, 'app', 'other.js'))).toHaveLength(2)
  })

  it('puts a file without a line at its start, and returns problems without a file as text', () => {
    const placed = bundleDiagnostics(
      {
        errors: [{ message: 'App entry "app/app.js" or "app/app.ts" does not exist.' }],
        warnings: [{ message: 'somewhere', file: 'app/a.js' }],
      },
      project,
    )
    expect(placed.unplaced).toEqual([
      'error: App entry "app/app.js" or "app/app.ts" does not exist.',
    ])
    expect(placed.files.get(path.join(project, 'app', 'a.js'))?.[0].range).toEqual({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 0 },
    })
  })
})

describe('readAppDir', () => {
  it('reads appDir, and uses app when it is missing or the text is not JSON', () => {
    expect(readAppDir('{ "appDir": "src/watch" }')).toBe('src/watch')
    expect(readAppDir('{ "appDir": "" }')).toBe('app')
    expect(readAppDir('{}')).toBe('app')
    expect(readAppDir('{ "appDir": ')).toBe('app')
    expect(readAppDir(undefined)).toBe('app')
    expect(readAppDir('null')).toBe('app')
  })
})

describe('isAppSource', () => {
  const project = path.resolve('/ws/watch')
  const at = (...parts: string[]): string => path.join(project, ...parts)

  it('takes source files under the app directory', () => {
    expect(isAppSource(at('app', 'app.ts'), project, 'app')).toBe(true)
    expect(isAppSource(at('app', 'screens', 'home.js'), project, 'app')).toBe(true)
    expect(isAppSource(at('app', 'data.json'), project, 'app')).toBe(true)
    expect(isAppSource(at('src', 'watch', 'App.TSX'), project, 'src/watch')).toBe(true)
    expect(SOURCE_EXTENSIONS).toContain('.mjs')
  })

  it('leaves out other files and places', () => {
    expect(isAppSource(at('app', 'notes.md'), project, 'app')).toBe(false)
    expect(isAppSource(at('scripts', 'x.js'), project, 'app')).toBe(false)
    expect(isAppSource(at('app'), project, 'app')).toBe(false)
    expect(isAppSource(at('app', 'node_modules', 'p', 'index.js'), project, 'app')).toBe(false)
    expect(isAppSource(path.resolve('/elsewhere/app/app.js'), project, 'app')).toBe(false)
  })

  it('leaves out the generated projects and dependencies when appDir is the project', () => {
    expect(isAppSource(at('app.js'), project, '.')).toBe(true)
    expect(isAppSource(at('platforms', 'wearos', 'app', 'app.js'), project, '.')).toBe(false)
    expect(isAppSource(at('node_modules', 'x', 'index.js'), project, '.')).toBe(false)
    expect(isAppSource(at('wear.config.json'), project, '.')).toBe(false)
  })
})
