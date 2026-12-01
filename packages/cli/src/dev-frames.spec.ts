import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  createFrameResolver,
  describeSource,
  firstProjectFrame,
  parseStackPositions,
} from './commands/dev-frames'
import { parseSourceMap } from './source-map'

const url = 'http://127.0.0.1:5180/__wear/app.js'
const isBundle = (value: string): boolean => value === url

describe('describeSource', () => {
  const project = path.join(os.tmpdir(), 'wear-frames-project')
  const named = (dir: string): string | undefined =>
    dir === path.resolve(os.tmpdir(), 'wear-frames-ws/packages/ui') ? '@wearjs/ui' : undefined

  it('names a project file relative to the project', () => {
    expect(describeSource('app/app.js', project, named)).toEqual({
      file: 'app/app.js',
      inProject: true,
    })
  })

  it('names a package of node_modules by its name and path', () => {
    expect(describeSource('node_modules/@wearjs/ui/dist/index.js', project, named)).toEqual({
      file: '@wearjs/ui/dist/index.js',
      inProject: false,
    })
    expect(
      describeSource('node_modules/.pnpm/a@1/node_modules/a/lib/x.js', project, named),
    ).toEqual({ file: 'a/lib/x.js', inProject: false })
  })

  it('names a linked package outside the project by its manifest, never by its directory', () => {
    const source = path.relative(
      project,
      path.resolve(os.tmpdir(), 'wear-frames-ws/packages/ui/dist/index.js'),
    )
    const described = describeSource(source, project, named)
    expect(described).toEqual({ file: '@wearjs/ui/dist/index.js', inProject: false })
    expect(path.isAbsolute(described.file)).toBe(false)
    expect(describeSource('../../elsewhere/file.js', project, () => undefined)).toEqual({
      file: 'file.js',
      inProject: false,
    })
  })

  it('does not treat virtual modules as files', () => {
    expect(describeSource('<stdin>', project)).toEqual({ file: '<stdin>', inProject: false })
    expect(describeSource('file:///etc/passwd', project).inProject).toBe(false)
  })

  it('finds a project that is reached through a link', () => {
    const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-frames-real-')))
    const link = `${real}-link`
    try {
      fs.symlinkSync(real, link, 'dir')
      expect(describeSource(path.join('..', path.basename(real), 'app/app.js'), link)).toEqual({
        file: 'app/app.js',
        inProject: true,
      })
    } finally {
      fs.rmSync(link, { force: true })
      fs.rmSync(real, { recursive: true, force: true })
    }
  })
})

describe('parseStackPositions', () => {
  it('reads the Chromium and the WebKit and Gecko forms and skips the rest', () => {
    const stack = [
      'TypeError: x is not a function',
      `    at onTap (${url}:12:5)`,
      `    at ${url}:30:2`,
      `    at async run (${url}:7:1)`,
      `onPress@${url}:3:9`,
      '    at new Promise (<anonymous>)',
      '    at native',
    ].join('\n')
    expect(parseStackPositions(stack)).toEqual([
      { url, line: 12, column: 5 },
      { url, line: 30, column: 2 },
      { url, line: 7, column: 1 },
      { url, line: 3, column: 9 },
    ])
  })

  it('stops at the limit', () => {
    const stack = Array.from({ length: 10 }, () => `    at f (${url}:1:1)`).join('\n')
    expect(parseStackPositions(stack, 3)).toHaveLength(3)
  })
})

describe('createFrameResolver', () => {
  const code = 'const a = 1;\nconst longer = 2;\n'
  const map = parseSourceMap({
    version: 3,
    sources: ['app/app.js', 'node_modules/@wearjs/ui/dist/index.js'],
    names: ['a'],
    // line 1: col 0 -> app/app.js 5:1 (name a); line 2: col 0 -> the package 9:3
    mappings: 'AAIAA;ACIE',
  })

  it('resolves positions of the bundle and reports the project files', () => {
    const resolver = createFrameResolver(code, '/proj', map)
    expect(
      resolver.resolve(
        [
          { url, line: 1, column: 3 },
          { url, line: 2, column: 1 },
        ],
        isBundle,
      ),
    ).toEqual([
      { file: 'app/app.js', line: 5, column: 1, name: 'a', inProject: true },
      { file: '@wearjs/ui/dist/index.js', line: 9, column: 3, inProject: false },
    ])
    expect([...resolver.projectFiles()]).toEqual(['app/app.js'])
  })

  it('answers null for a foreign url, bad positions and columns past the line', () => {
    const resolver = createFrameResolver(code, '/proj', map)
    const bad = [
      { url: 'http://evil.example/__wear/app.js', line: 1, column: 1 },
      { url, line: 0, column: 1 },
      { url, line: 1, column: 0 },
      { url, line: 99, column: 1 },
      { url, line: 1, column: 500 },
      { url, line: 1.5, column: 1 },
      { url, line: '1', column: 1 },
      { url: 5, line: 1, column: 1 },
      null,
    ]
    expect(resolver.resolve(bad as never, isBundle)).toEqual(bad.map(() => null))
  })

  it('answers null for everything when the bundle has no usable map', () => {
    const resolver = createFrameResolver('var a\n', '/proj')
    expect(resolver.resolve([{ url, line: 1, column: 1 }], isBundle)).toEqual([null])
    expect(resolver.projectFiles().size).toBe(0)
  })

  it('picks the first frame of the developer own source', () => {
    const resolver = createFrameResolver(code, '/proj', map)
    const stack = [`Error: x`, `    at lib (${url}:2:1)`, `    at app (${url}:1:1)`].join('\n')
    expect(firstProjectFrame(stack, resolver, isBundle)).toMatchObject({ file: 'app/app.js' })
    expect(firstProjectFrame(`    at lib (${url}:2:1)`, resolver, isBundle)).toBeUndefined()
  })
})
