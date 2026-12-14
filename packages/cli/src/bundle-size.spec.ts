import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as zlib from 'zlib'
import { buildDeviceBundle } from './commands/sync'
import type { BundleForm } from './engine-facts'
import { initProject } from './commands/init'

/**
 * `size.bundle` of the performance guide (docs/guide/performance.md): the
 * bytes of the release bundle of an app, as `wear sync` writes it, against a
 * limit for each app and each form of the script. The `es5` form is bundled,
 * lowered to ES5 and minified (Wear OS with Rhino); the `stage1` form is
 * bundled and minified without the lowering (watchOS, and Wear OS with QuickJS).
 * A limit changes in the commit that changes the number on purpose, here and
 * in the guide, which a test compares with the limits below.
 * `WEAR_SIZE_REPORT=1` prints the sizes.
 */
const root = path.resolve(__dirname, '../../..')

/**
 * The release bundle of each app, in bytes, may not exceed this. Each limit is
 * the size of the bundle when the limit was set plus 20 %, rounded up to 100
 * bytes. A limit is lowered when a bundle shrinks. It is raised only together
 * with a runtime feature, in the commit that adds it and states the growth,
 * and only where the old limit no longer holds.
 */
const BUDGETS: Record<BundleForm, Record<string, number>> = {
  es5: {
    starter: 37_300,
    workouts: 50_700,
    tempo: 116_600,
  },
  stage1: {
    starter: 34_400,
    workouts: 34_300,
    tempo: 85_200,
  },
}

const readManifest = (dir: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.join(root, 'packages', dir, 'package.json'), 'utf8'))

/** A `./dist/esm/…js` path of a manifest as the matching path of the sources. */
const toSource = (file: string): string =>
  file.replace(/^(\.\/)?dist\/esm\//, './src/').replace(/\.js$/, '.ts')

/**
 * Put a package into `node_modules` as an install does, with its own
 * manifest, except that its ES module paths lead to a copy of its sources:
 * the bundle is built from the ES module build of the packages, so the
 * bundler drops what the app does not use.
 */
function stagePackage(project: string, dir: string): void {
  const manifest = readManifest(dir)
  const target = path.join(project, 'node_modules', manifest.name)
  fs.cpSync(path.join(root, 'packages', dir, 'src'), target + '/src', {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  fs.writeFileSync(path.join(target, 'commonjs.js'), 'exports.unused = true\n')
  const exportsMap: Record<string, Record<string, string>> = {}
  for (const [subpath, conditions] of Object.entries<Record<string, string>>(manifest.exports)) {
    exportsMap[subpath] = { module: toSource(conditions.module), default: './commonjs.js' }
  }
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({
      name: manifest.name,
      main: './commonjs.js',
      exports: exportsMap,
      sideEffects: Array.isArray(manifest.sideEffects)
        ? manifest.sideEffects.filter((file: string) => file.includes('/esm/')).map(toSource)
        : manifest.sideEffects,
    }),
  )
}

/** The folders of `packages/` that hold the `@wearjs` packages named in a manifest. */
const packageFolders = (names: string[]): string[] => {
  const folders: string[] = []
  for (const name of names) {
    const short = name.replace('@wearjs/', '')
    const folder = fs.existsSync(path.join(root, 'packages', short))
      ? short
      : `plugins/${short.replace(/^plugin-/, '')}`
    folders.push(folder)
  }
  return folders
}

const projects: string[] = []

/** A project for an app: the starter, or a copy of a folder of `examples/`. */
const project = (example?: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-size-'))
  projects.push(dir)
  let names = ['@wearjs/core', '@wearjs/wearx', '@wearjs/ui']
  if (example === undefined) {
    initProject({ projectDir: dir, appName: 'Starter', appId: 'com.example.starter' })
  } else {
    const from = path.join(root, 'examples', example)
    fs.cpSync(from, dir, {
      recursive: true,
      filter: source => !/(README\.md|\.spec\.ts|\.scenario\.ts|node_modules)$/.test(source),
    })
    const manifest = JSON.parse(fs.readFileSync(path.join(from, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    names = [
      ...new Set([
        ...names,
        ...Object.keys(manifest.dependencies ?? {}).filter(name => name.startsWith('@wearjs/')),
      ]),
    ]
  }
  for (const folder of packageFolders(names)) stagePackage(dir, folder)
  return dir
}

afterAll(() => {
  for (const dir of projects) fs.rmSync(dir, { recursive: true, force: true })
})

describe('the release bundle of', () => {
  it.each(
    (['es5', 'stage1'] as const).flatMap(form => [
      ['starter', undefined, form],
      ['workouts', 'workouts', form],
      ['tempo', 'tempo', form],
    ]) as [string, string | undefined, BundleForm][],
  )('%s stays within its size limit (%s, %s)', (name, example, form) => {
    const bundle = buildDeviceBundle(project(example), { form })
    const bytes = Buffer.byteLength(bundle)
    const gzip = zlib.gzipSync(bundle).length
    if (process.env.WEAR_SIZE_REPORT) {
      process.stderr.write(`size.bundle ${name} ${form}: ${bytes} bytes, ${gzip} bytes gzip\n`)
    }
    expect(bytes).toBeLessThanOrEqual(BUDGETS[form][name])
    expect(gzip).toBeLessThan(bytes)
  })
})

describe('the performance guide', () => {
  const guide = fs.readFileSync(path.join(root, 'docs/guide/performance.md'), 'utf8')
  const bytes = (text: string): number => Number(text.replace(/,/g, ''))
  const label = (name: string): string => (name === 'starter' ? 'starter' : `\`examples/${name}\``)

  it.each(Object.entries(BUDGETS.stage1))(
    'names the limit of %s for each platform (stage1)',
    (name, limit) => {
      const row = guide
        .split('\n')
        .map(line => line.split('|').map(cell => cell.trim()))
        .find(cells => cells[1] === `\`size.bundle\`, ${label(name)}`)
      expect(row?.slice(2, 4).map(cell => bytes(cell.replace(/ bytes$/, '')))).toEqual([
        limit,
        limit,
      ])
    },
  )

  it('names the limits of the ES5 form', () => {
    const sentence =
      /A Rhino shell loads the ES5 form, with limits of [^.]*\./.exec(guide)?.[0] ?? ''
    expect([...sentence.matchAll(/([\d,]+) bytes for/g)].map(match => bytes(match[1]))).toEqual([
      BUDGETS.es5.starter,
      BUDGETS.es5.workouts,
      BUDGETS.es5.tempo,
    ])
  })
})
