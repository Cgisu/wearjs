import * as fs from 'fs'
import * as path from 'path'
import { createRequire } from 'module'
import { build as bundle } from 'esbuild'
import { ICON_SIZES, renderIcon } from './icons'
import { createManifest } from './manifest'
import { DEVTOOLS_HTML, PANEL_CSS, guideUrl, panelHtml } from './pages'
import { createZip } from './zip'
import type { ZipEntry } from './zip'
import { NOTICES_FILE, checkNotices } from '../../../../scripts/third-party'

export const ZIP_NAME = 'wearjs-devtools-extension.zip'

export interface BuildOptions {
  /** The package directory (holds package.json and src). */
  packageDir: string
  /** Directory the unpacked extension is written to; it is emptied first. */
  outDir: string
  /** The inspector script; defaults to `@wearjs/devtools/devtools.js`. */
  inspectorScript?: string
  /** The inspector stylesheet; defaults to `@wearjs/devtools/devtools.css`. */
  inspectorStyle?: string
  /** Also write the store upload archive next to the files. Default true. */
  zip?: boolean
}

export interface BuildResult {
  /** Paths inside `outDir`, forward slashes, sorted. */
  files: string[]
  zipPath?: string
}

const resolveInspector = (packageDir: string, specifier: string): string => {
  const require = createRequire(path.join(packageDir, 'package.json'))
  let resolved: string
  try {
    resolved = require.resolve(specifier)
  } catch {
    throw new Error(
      `Cannot resolve ${specifier}. Build the inspector first: pnpm --filter @wearjs/devtools build`,
    )
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `${specifier} points at ${resolved}, which does not exist. ` +
        'Build the inspector first: pnpm --filter @wearjs/devtools build',
    )
  }
  return resolved
}

/** The notices of the packages bundled into the inspector, from `@wearjs/devtools`. */
const resolveNotices = (packageDir: string): string =>
  path.join(
    path.dirname(
      createRequire(path.join(packageDir, 'package.json')).resolve('@wearjs/devtools/package.json'),
    ),
    NOTICES_FILE,
  )

const bundleEntry = async (packageDir: string, entry: string, notices: string): Promise<Buffer> => {
  const result = await bundle({
    entryPoints: [path.join(packageDir, 'src', entry)],
    bundle: true,
    write: false,
    metafile: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2017',
    legalComments: 'none',
    logLevel: 'silent',
    tsconfigRaw: { compilerOptions: {} },
  })
  checkNotices(entry, Object.keys(result.metafile.inputs), notices)
  const output = result.outputFiles[0]
  if (!output) {
    throw new Error(`esbuild produced no output for ${entry}`)
  }
  return Buffer.from(output.contents)
}

/** Write the unpacked extension (and optionally its zip) and report what was written. */
export const buildExtension = async (options: BuildOptions): Promise<BuildResult> => {
  const { packageDir, outDir } = options
  const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as {
    version: string
    repository?: { url?: string }
  }
  const script =
    options.inspectorScript ?? resolveInspector(packageDir, '@wearjs/devtools/devtools.js')
  const style =
    options.inspectorStyle ?? resolveInspector(packageDir, '@wearjs/devtools/devtools.css')
  for (const file of [script, style]) {
    if (!fs.existsSync(file)) {
      throw new Error(
        `Inspector asset ${file} is missing. Build the inspector first: pnpm --filter @wearjs/devtools build`,
      )
    }
  }

  const notices = resolveNotices(packageDir)

  const entries: ZipEntry[] = [
    {
      name: 'manifest.json',
      data: Buffer.from(JSON.stringify(createManifest(pkg.version), null, 2) + '\n'),
    },
    { name: 'devtools.html', data: Buffer.from(DEVTOOLS_HTML) },
    { name: 'devtools-page.js', data: await bundleEntry(packageDir, 'devtools-page.ts', notices) },
    { name: 'panel.html', data: Buffer.from(panelHtml(guideUrl(pkg.repository?.url))) },
    { name: 'panel.css', data: Buffer.from(PANEL_CSS) },
    { name: 'panel.js', data: await bundleEntry(packageDir, 'panel.ts', notices) },
    { name: 'inspector.js', data: fs.readFileSync(script) },
    { name: 'inspector.css', data: fs.readFileSync(style) },
    { name: NOTICES_FILE, data: fs.readFileSync(notices) },
    ...ICON_SIZES.map(size => ({ name: `icons/icon-${size}.png`, data: renderIcon(size) })),
  ]

  fs.rmSync(outDir, { recursive: true, force: true })
  for (const entry of entries) {
    const target = path.join(outDir, ...entry.name.split('/'))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, entry.data)
  }
  const result: BuildResult = { files: entries.map(entry => entry.name).sort() }
  if (options.zip !== false) {
    result.zipPath = path.join(outDir, ZIP_NAME)
    fs.writeFileSync(result.zipPath, createZip(entries))
  }
  return result
}
