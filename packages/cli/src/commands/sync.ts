import * as fs from 'fs'
import * as path from 'path'
import { buildSync } from 'esbuild'
import { loadConfig } from '../config'
import { writeFileEnsuring } from '../fsutil'
import { getPlatformDefinition } from '../platforms'
import { addedPlatforms, platformContext, platformDirFor } from './add'

export interface SyncResult {
  platform: string
  /** Bundle size in bytes. */
  bundleBytes: number
  manifests: string[]
}

/**
 * Bundle the app (esbuild, single file, ES2020) and copy it into every
 * added platform (or one platform), refreshing generated manifests.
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
    // ES2017: QuickJS handles it fully and Rhino (Wear OS) lacks newer
    // syntax like optional chaining, which esbuild transforms away here.
    target: 'es2017',
    mainFields: ['module', 'main'],
    absWorkingDir: projectDir,
    logLevel: 'silent',
  })
  const appJs = bundle.outputFiles[0].text

  const results: SyncResult[] = []
  for (const name of targets) {
    const definition = getPlatformDefinition(name)
    const platformDir = platformDirFor(projectDir, name)
    if (!fs.existsSync(platformDir)) {
      throw new Error(`platforms/${name} not found. Run "wear add ${name}" first.`)
    }

    const ctx = platformContext(projectDir, definition)
    writeFileEnsuring(path.join(platformDir, definition.appAssetDir, 'app.js'), appJs)

    const manifests: string[] = []
    for (const manifest of definition.manifests(ctx)) {
      writeFileEnsuring(path.join(platformDir, manifest.path), manifest.content)
      manifests.push(manifest.path)
    }

    results.push({ platform: name, bundleBytes: Buffer.byteLength(appJs), manifests })
  }
  return results
}
