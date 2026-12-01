import * as fs from 'fs'
import * as path from 'path'
import { buildSync, transformSync } from 'esbuild'
import * as ts from 'typescript'
import { scanAssets } from '../assets'
import { loadConfig } from '../config'
import { getPlatformDefinition } from '../platforms'
import { addedPlatforms, platformContext, platformDirFor } from './add'
import { applyShell, writeIfChanged } from './shell'

export interface SyncResult {
  platform: string
  /** Bundle size in bytes. */
  bundleBytes: number
  /** Shell files rewritten or removed because the generated shell changed. */
  refreshed: string[]
  /** The images of `<appDir>/assets/` that went into the platform project. */
  assets: { count: number; bytes: number; skipped: string[] }
}

/**
 * The app entry file for a project, or an error that says how to fix it.
 * Shared by `wear sync` and `wear dev`.
 */
export function resolveAppEntry(projectDir: string): string {
  const config = loadConfig(projectDir)
  const entry = path.join(projectDir, config.appDir, 'app.js')
  if (!fs.existsSync(entry)) {
    throw new Error(
      `App entry "${config.appDir}/app.js" does not exist. Run "wear init" or fix appDir in wear.config.json.`,
    )
  }
  return entry
}

/** The compile-time constants every bundle defines; release bundles fold the dev hooks away. */
export const bundleDefine = (dev: boolean): Record<string, string> => ({
  __WEAR_DEV__: dev ? 'true' : 'false',
})

/**
 * The device bundle: the app bundled with esbuild, lowered to ES5 and, for a
 * release, minified. It is what `wear sync` writes into the platform
 * projects and what `wear dev` hands to a running debug build; it is built
 * from the source and touches no file. `entry` defaults to the project's
 * app entry.
 */
export function buildDeviceBundle(
  projectDir: string,
  options: { dev?: boolean; entry?: string } = {},
): string {
  const entry = options.entry ?? resolveAppEntry(projectDir)
  const bundle = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'neutral',
    // Stage 1 of 2: esbuild bundles and strips ES2018+ (optional chaining,
    // nullish coalescing). It cannot lower const/destructuring/default
    // parameters to ES5, so stage 2 below finishes the job.
    target: 'es2017',
    mainFields: ['module', 'main'],
    define: bundleDefine(Boolean(options.dev)),
    absWorkingDir: projectDir,
    logLevel: 'silent',
  })
  // Stage 2: lower to ES5 with tsc. Rhino 1.7.15 (Wear OS) rejects
  // ES2015 syntax even at VERSION_ES6 — default and destructured
  // parameters fail to parse with "missing formal parameter"
  // (https://mozilla.github.io/rhino/compat/engines.html). One ES5 bundle
  // ships to every shell; QuickJS (watchOS) executes ES5 identically.
  const lowered = ts.transpileModule(bundle.outputFiles[0].text, {
    fileName: 'app.js',
    compilerOptions: {
      allowJs: true,
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.None,
      // Without this, tsc lowers for...of, spread, and array destructuring as
      // if every iterable were an array (an index loop over `.length`), so
      // iterating a Set, a Map, or a generator silently yields nothing. With
      // it, the emitted helpers go through Symbol.iterator, which both
      // engines provide.
      downlevelIteration: true,
    },
  }).outputText
  // Stage 3, release bundles only: minify. The engines parse the script on
  // every launch, and with `__WEAR_DEV__` false this also removes the
  // branches that only development builds take. Development bundles stay
  // readable so error positions are useful.
  const appJs = options.dev
    ? lowered
    : transformSync(lowered, { minify: true, target: 'es5', legalComments: 'none' }).code
  return appJs
}

/**
 * Bundle the app (esbuild, single file), lower it to ES5, and copy it into
 * every added platform (or one platform), regenerating the native shell when the CLI or
 * wear.config.json changed it.
 * Watch engines execute plain scripts, so the bundle is an IIFE with all
 * dependencies (including @wearjs/ui) inlined. With `dev`, the bundle is built
 * with `__WEAR_DEV__` true so the runtime emits developer-tools events;
 * release bundles define it false and the hooks fold away.
 */
export function syncProject(
  projectDir: string,
  only?: string,
  options: { dev?: boolean } = {},
): SyncResult[] {
  const entry = resolveAppEntry(projectDir)

  // Read and checked before anything is written: an image over a limit stops
  // the sync with the platforms untouched. The platform generators read the
  // same folder, so the files are copied as managed files of the shell.
  const assets = scanAssets(path.dirname(entry))

  const targets = only ? [only] : addedPlatforms(projectDir)
  if (targets.length === 0) {
    throw new Error('No platforms added yet. Run "wear add <platform>" first.')
  }

  const appJs = buildDeviceBundle(projectDir, { dev: options.dev })

  const results: SyncResult[] = []
  for (const name of targets) {
    const definition = getPlatformDefinition(name)
    const platformDir = platformDirFor(projectDir, name)
    if (!fs.existsSync(platformDir)) {
      throw new Error(`platforms/${name} not found. Run "wear add ${name}" first.`)
    }

    const ctx = platformContext(projectDir, definition)
    const shell = applyShell(ctx, definition, { fresh: false })
    writeIfChanged(path.join(platformDir, definition.appAssetDir, 'app.js'), appJs)

    results.push({
      platform: name,
      bundleBytes: Buffer.byteLength(appJs),
      refreshed: [...shell.written, ...shell.created, ...shell.removed],
      assets: { count: assets.files.length, bytes: assets.bytes, skipped: assets.skipped },
    })
  }
  return results
}
