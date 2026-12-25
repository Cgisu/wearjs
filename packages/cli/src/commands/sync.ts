import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { buildSync, transformSync } from 'esbuild'
import type { Message } from 'esbuild'
import { scanAssets } from '../assets'
import { loadConfig } from '../config'
import { checkEngineSupport, engineLabels, enginesFor, formatEngineFinding } from '../engine-facts'
import type { EngineFinding, EngineName } from '../engine-facts'
import { getPlatformDefinition } from '../platforms'
import { resolveCapabilities } from '../platforms/capabilities'
import type { ShellCapabilities } from '../platforms/capabilities'
import { discoverPlugins } from '../plugins/discover'
import { realProjectDir } from '../project-root'
import { updateLock } from '../plugins/lock'
import { addedPlatforms, platformContext, platformDirFor } from './add'
import { applyShell, writeIfChanged } from './shell'

/** The syntax of the script that every shell loads; the engine parses it. */
const BUNDLE_TARGET = 'es2017'

export interface SyncResult {
  platform: string
  /** Bundle size in bytes. */
  bundleBytes: number
  /** Shell files rewritten or removed because the generated shell changed. */
  refreshed: string[]
  /** The images of `<appDir>/assets/` that went into the platform project. */
  assets: { count: number; bytes: number; skipped: string[] }
  /** Hand edits of generated files that were replaced, a shell from a newer CLI (applyShell). */
  shellWarnings: string[]
  /**
   * What the bundle uses that an engine of the added platforms lacks and that
   * fails only when it runs, one printable line each; the same for every
   * platform of one sync.
   */
  engineWarnings?: string[]
  /**
   * The lines `wear-plugins.lock.json` gained (`+ …`) and lost (`- …`); the
   * same for every platform of one sync.
   */
  lockChanges?: string[]
}

/** The file names an app entry can have, in the order they are looked for. */
export const APP_ENTRY_FILES = ['app.js', 'app.ts'] as const

/**
 * The app entry file for a project, or an error that says how to fix it.
 * The entry is `<appDir>/app.js` or `<appDir>/app.ts`; the bundler removes the
 * types of a TypeScript entry and does not check them. Shared by `wear sync`,
 * `wear dev`, `wear build` and `wear run`.
 */
export function resolveAppEntry(projectDir: string): string {
  const config = loadConfig(projectDir)
  const found = APP_ENTRY_FILES.map(name => path.join(projectDir, config.appDir, name)).filter(
    file => fs.existsSync(file),
  )
  if (found.length > 1) {
    throw new Error(
      `Both "${config.appDir}/app.js" and "${config.appDir}/app.ts" exist. Keep one app entry and remove the other.`,
    )
  }
  if (found.length === 0) {
    throw new Error(
      `App entry "${config.appDir}/app.js" or "${config.appDir}/app.ts" does not exist. Run "wear init" or fix appDir in wear.config.json.`,
    )
  }
  return found[0]
}

/**
 * The compile-time constants every bundle defines; release bundles fold the
 * dev hooks away. A development bundle also declares the project's
 * capabilities, which the runtime reports to the developer tools.
 */
export const bundleDefine = (
  dev: boolean,
  capabilities?: ShellCapabilities,
): Record<string, string> => ({
  __WEAR_DEV__: dev ? 'true' : 'false',
  // A string literal: an object define would be copied into every module.
  ...(dev && capabilities
    ? { __WEAR_CAPABILITIES__: JSON.stringify(JSON.stringify(capabilities)) }
    : {}),
})

/** The capabilities a development bundle declares, or none when the project has no valid config. */
export function devCapabilities(projectDir: string): ShellCapabilities | undefined {
  try {
    return resolveCapabilities(loadConfig(projectDir), discoverPlugins(projectDir))
  } catch {
    return undefined
  }
}

/** The source map of a development device bundle. */
export interface DeviceBundleMaps {
  /** esbuild's map: the bundle to the developer's source files. */
  bundle: string
}

export interface DeviceBundleBuild {
  /** The text `wear sync` writes into the platform projects. */
  code: string
  /**
   * Development bundles only: the content id the first line of `code`
   * declares as `__WEAR_BUNDLE_ID__`, and the bundler's source map.
   */
  contentId?: string
  maps?: DeviceBundleMaps
  /** esbuild's warnings, with positions in the developer's files. */
  warnings?: Message[]
  /**
   * With `engines`: what the script uses that one of those engines lacks
   * (`checkEngineSupport`). An `error` means the engine refuses the script;
   * the caller decides whether to write it.
   */
  engine?: EngineFinding[]
}

/**
 * Lines a development bundle carries in front of the bundler's text (the line
 * that declares its content id); a position of the bundle is this many lines
 * further down than the same position of the text the map describes.
 */
export const BUNDLE_ID_LINES = 1

/** The first line of a development bundle. */
export const bundleIdLine = (contentId: string): string =>
  `var __WEAR_BUNDLE_ID__ = ${JSON.stringify(contentId)};\n`

/** The content id a development bundle declares in its first line, if it does. */
export function readBundleId(code: string): string | undefined {
  return /^var __WEAR_BUNDLE_ID__ = "([0-9a-f]{16})";\n/.exec(code.slice(0, 80))?.[1]
}

/**
 * The id of a development bundle: a hash of the bundler's text and of its
 * map. The map is part of it because two builds can print the same text
 * from sources whose lines differ (a blank line, a comment), and a position
 * must never be read through the map of the other one. A counter would not do:
 * it starts over when the server restarts while the app keeps running.
 */
const contentIdOf = (text: string, maps: DeviceBundleMaps): string =>
  createHash('sha256').update(text).update('\0').update(maps.bundle).digest('hex').slice(0, 16)

/**
 * The engines the bundle is checked against: those of the platforms the
 * project has added, with the name of each in the findings.
 */
export function projectEngineCheck(projectDir: string): {
  engines: EngineName[]
  labels: Partial<Record<EngineName, string>>
} {
  const platforms = addedPlatforms(projectDir)
  return { engines: enginesFor(platforms), labels: engineLabels(platforms) }
}

/**
 * The device bundle: the app bundled with esbuild and, for a release,
 * minified. It is what `wear sync` writes into the platform projects and
 * what `wear dev` hands to a running debug build; it is built from the source
 * and touches no file. `entry` defaults to the project's app entry.
 *
 * A development bundle also returns esbuild's source map and starts with one
 * line that declares its content id, which the app reports in its
 * developer-tools events so tools know which map belongs to the script.
 * A release bundle has neither. `minify: false` leaves a release bundle
 * unminified, as a scenario file of a test run is evaluated.
 */
export function buildDeviceBundleDetailed(
  projectDir: string,
  options: {
    dev?: boolean
    entry?: string
    engines?: readonly EngineName[]
    /** The name of each engine in the findings (`engineLabels`). */
    labels?: Partial<Record<EngineName, string>>
    minify?: boolean
  } = {},
): DeviceBundleBuild {
  const entry = options.entry ?? resolveAppEntry(projectDir)
  const dev = Boolean(options.dev)
  // The map is returned beside the text and the text carries no comment about
  // it; `outfile` fixes where the map's source paths start (the project
  // directory, by its real path).
  const root = realProjectDir(projectDir)
  const bundle = buildSync({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    // Syntax newer than ES2017 (optional chaining, nullish coalescing) is
    // rewritten; the engine parses the rest.
    target: BUNDLE_TARGET,
    mainFields: ['module', 'main'],
    // A package's ES module build (the `module` export condition of the
    // wear.js packages), so the bundler drops what the app does not use and
    // the code that only a `__WEAR_DEV__` build reaches. A CommonJS module is
    // bundled whole. `module` also applies to `require`, so a package that is
    // both imported and required is bundled once.
    conditions: ['module'],
    define: bundleDefine(dev, dev ? devCapabilities(projectDir) : undefined),
    absWorkingDir: root,
    logLevel: 'silent',
    ...(dev
      ? { sourcemap: 'external', sourcesContent: false, outfile: path.join(root, 'app.js') }
      : {}),
    write: false,
  })
  const text = bundle.outputFiles.find(file => !file.path.endsWith('.map'))?.text ?? ''
  const maps: DeviceBundleMaps | undefined = dev
    ? { bundle: bundle.outputFiles.find(file => file.path.endsWith('.map'))?.text ?? '' }
    : undefined
  // The text the engine parses (minifying changes no syntax) is checked
  // against what the added platforms' engines lack.
  const found = {
    warnings: bundle.warnings,
    ...(options.engines === undefined
      ? {}
      : {
          engine: checkEngineSupport(text, {
            engines: options.engines,
            labels: options.labels,
            maps,
          }),
        }),
  }
  if (maps) {
    const contentId = contentIdOf(text, maps)
    return { code: bundleIdLine(contentId) + text, contentId, maps, ...found }
  }
  if (options.minify === false) return { code: text, ...found }
  // Release bundles only: the engine parses the script on every launch. The
  // bundler already left out the modules that only development builds reach;
  // minifying removes the empty `if (false)` branches that remain.
  // Development bundles stay readable so error positions are useful.
  const { code } = transformSync(text, {
    minify: true,
    target: BUNDLE_TARGET,
    legalComments: 'none',
  })
  return { code, ...found }
}

/** The text of the device bundle; see `buildDeviceBundleDetailed`. */
export function buildDeviceBundle(
  projectDir: string,
  options: { dev?: boolean; entry?: string } = {},
): string {
  return buildDeviceBundleDetailed(projectDir, options).code
}

/**
 * Bundle the app (esbuild, single file) and copy it into every added platform
 * (or one platform), regenerating the native shell when the CLI or
 * wear.config.json changed it. Each platform gets the same script.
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

  // The bundle is checked against the engines of all added platforms,
  // whichever platform this sync writes.
  const build = buildDeviceBundleDetailed(projectDir, {
    dev: options.dev,
    ...projectEngineCheck(projectDir),
  })
  const findings = build.engine ?? []
  if (findings.some(finding => finding.level === 'error')) {
    throw new Error(
      [
        ...findings.map(formatEngineFinding),
        'A watch engine cannot parse the bundle; nothing was written.',
      ].join('\n'),
    )
  }
  const engineWarnings = findings.map(formatEngineFinding)
  // What the enabled plugins from other packages add, recorded for review.
  const lockChanges = updateLock(projectDir)

  const results: SyncResult[] = []
  for (const name of targets) {
    const definition = getPlatformDefinition(name)
    const platformDir = platformDirFor(projectDir, name)
    if (!fs.existsSync(platformDir)) {
      throw new Error(`platforms/${name} not found. Run "wear add ${name}" first.`)
    }

    const ctx = platformContext(projectDir, definition)
    const shell = applyShell(ctx, definition, { fresh: false })
    writeIfChanged(path.join(platformDir, definition.appAssetDir, 'app.js'), build.code)

    results.push({
      platform: name,
      bundleBytes: Buffer.byteLength(build.code),
      refreshed: [...shell.written, ...shell.created, ...shell.removed],
      assets: { count: assets.files.length, bytes: assets.bytes, skipped: assets.skipped },
      shellWarnings: shell.warnings,
      engineWarnings,
      lockChanges,
    })
  }
  return results
}
