import * as fs from 'fs'
import * as path from 'path'
import { createRequire } from 'module'
import { build as bundle } from 'esbuild'
import { ICON_SIZE, renderIcon } from './icon'
import { generateSnippets } from './snippets'
import { NOTICES_FILE, checkNotices } from '../../../../scripts/third-party'

export interface BuildOptions {
  /** The package directory (holds package.json and src). */
  packageDir: string
  /** Directory the extension is written to (the manifest refers to it as `dist`). */
  outDir: string
  /** The CLI's JSON Schema for wear.config.json; defaults to the one in `@wearjs/cli`. */
  schemaPath?: string
  /** The UI package's builders (`builders.ts` or `builders.d.ts`); defaults to `@wearjs/ui`'s. */
  buildersPath?: string
  /** The inspector's script and stylesheet; default `@wearjs/devtools/devtools.js` and `.css`. */
  inspectorScript?: string
  inspectorStyle?: string
}

export interface BuildResult {
  /** Paths inside `outDir`, forward slashes, sorted. */
  files: string[]
}

const resolveFrom = (packageDir: string, specifier: string, hint: string): string => {
  try {
    return createRequire(path.join(packageDir, 'package.json')).resolve(specifier)
  } catch {
    throw new Error(`Cannot resolve ${specifier}. ${hint}`)
  }
}

const listFiles = (dir: string, prefix = ''): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory()
        ? listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    )
    .sort()

/**
 * Write the files the manifest points at: the bundled extension, the
 * configuration schema (copied, so validation works without the CLI
 * installed), the snippets (generated) and the icon (generated, so no binary
 * is tracked).
 */
export const buildExtension = async (options: BuildOptions): Promise<BuildResult> => {
  const { packageDir, outDir } = options
  const schemaPath =
    options.schemaPath ??
    resolveFrom(
      packageDir,
      '@wearjs/cli/schema/wear.config.schema.json',
      'Install the workspace first: pnpm install',
    )
  const buildersPath =
    options.buildersPath ??
    path.join(
      path.dirname(
        resolveFrom(
          packageDir,
          '@wearjs/ui',
          'Build the UI package first: pnpm --filter @wearjs/ui build',
        ),
      ),
      'builders.d.ts',
    )
  const inspectorHint = 'Build the inspector first: pnpm --filter @wearjs/devtools build'
  const inspectorScript =
    options.inspectorScript ??
    resolveFrom(packageDir, '@wearjs/devtools/devtools.js', inspectorHint)
  const inspectorStyle =
    options.inspectorStyle ??
    resolveFrom(packageDir, '@wearjs/devtools/devtools.css', inspectorHint)
  const notices = path.join(
    path.dirname(
      resolveFrom(packageDir, '@wearjs/devtools/package.json', 'Install the workspace first'),
    ),
    NOTICES_FILE,
  )
  for (const file of [schemaPath, buildersPath, inspectorScript, inspectorStyle]) {
    if (!fs.existsSync(file)) {
      throw new Error(`${file} does not exist. Build the workspace first: pnpm build`)
    }
  }

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(path.join(outDir, 'schemas'), { recursive: true })
  fs.mkdirSync(path.join(outDir, 'snippets'), { recursive: true })
  fs.mkdirSync(path.join(outDir, 'inspector'), { recursive: true })

  // `vscode` is provided by the editor at run time, never bundled
  // (code.visualstudio.com/api/working-with-extensions/bundling-extension).
  // Node 20 is the runtime of VS Code 1.93, the minimum `engines.vscode`.
  const result = await bundle({
    entryPoints: [path.join(packageDir, 'src', 'extension.ts')],
    outfile: path.join(outDir, 'extension.js'),
    bundle: true,
    metafile: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
    legalComments: 'none',
    logLevel: 'silent',
    tsconfigRaw: { compilerOptions: {} },
  })
  checkNotices('extension.js', Object.keys(result.metafile.inputs), notices)

  fs.copyFileSync(schemaPath, path.join(outDir, 'schemas', 'wear.config.schema.json'))
  const snippets = generateSnippets(
    fs.readFileSync(buildersPath, 'utf8'),
    path.basename(buildersPath),
  )
  fs.writeFileSync(
    path.join(outDir, 'snippets', 'wear.json'),
    `${JSON.stringify(snippets, null, 2)}\n`,
  )
  fs.writeFileSync(path.join(outDir, 'icon.png'), renderIcon(ICON_SIZE))
  // The inspector of the session file panel, the same script the dev page serves.
  fs.copyFileSync(inspectorScript, path.join(outDir, 'inspector', 'devtools.js'))
  fs.copyFileSync(inspectorStyle, path.join(outDir, 'inspector', 'devtools.css'))
  fs.copyFileSync(notices, path.join(outDir, NOTICES_FILE))

  return { files: listFiles(outDir) }
}
