import * as fs from 'fs'
import * as path from 'path'
import { buildSync } from 'esbuild'
import * as ts from 'typescript'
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
}

/**
 * Bundle the app (esbuild, single file), lower it to ES5, and copy it into
 * every added platform (or one platform), regenerating the native shell when the CLI or
 * wear.config.json changed it.
 * Watch engines execute plain scripts, so the bundle is an IIFE with all
 * dependencies (including @wearjs/ui) inlined.
 */
export function syncProject(projectDir: string, only?: string): SyncResult[] {
  const config = loadConfig(projectDir)
  const entry = path.join(projectDir, config.appDir, 'app.js')
  if (!fs.existsSync(entry)) {
    throw new Error(
      `App entry "${config.appDir}/app.js" does not exist. Run "wear init" or fix appDir in wear.config.json.`,
    )
  }

  const targets = only ? [only] : addedPlatforms(projectDir)
  if (targets.length === 0) {
    throw new Error('No platforms added yet. Run "wear add <platform>" first.')
  }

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
    absWorkingDir: projectDir,
    logLevel: 'silent',
  })
  // Stage 2: lower to ES5 with tsc. Rhino 1.7.15 (Wear OS) rejects
  // ES2015 syntax even at VERSION_ES6 — default and destructured
  // parameters fail to parse with "missing formal parameter"
  // (https://mozilla.github.io/rhino/compat/engines.html). One ES5 bundle
  // ships to every shell; QuickJS (watchOS) executes ES5 identically.
  const appJs = ts.transpileModule(bundle.outputFiles[0].text, {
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
      refreshed: [...shell.written, ...shell.removed],
    })
  }
  return results
}
