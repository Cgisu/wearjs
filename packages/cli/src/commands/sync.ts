import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { buildSync, transformSync } from 'esbuild'
import type { Message } from 'esbuild'
import * as ts from 'typescript'
import { scanAssets } from '../assets'
import { loadConfig } from '../config'
import {
  checkEngineSupport,
  engineLabels,
  enginesFor,
  formatEngineFinding,
  locateBeforeLowering,
} from '../engine-facts'
import type { EngineFinding, EngineName } from '../engine-facts'
import { classLowering, WEAR_LOWERING_HELPERS } from '../lowering'
import type { UnloweredClass } from '../lowering'
import { getPlatformDefinition } from '../platforms'
import { resolveCapabilities } from '../platforms/capabilities'
import type { ShellCapabilities } from '../platforms/capabilities'
import { discoverPlugins } from '../plugins/discover'
import { realProjectDir } from '../project-root'
import { updateLock } from '../plugins/lock'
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

/** The source maps of the two stages that make a development device bundle. */
export interface DeviceBundleMaps {
  /** esbuild's map: the esbuild output to the developer's source files. */
  bundle: string
  /** The TypeScript lowering's map: the lowered text to the esbuild output. */
  lowering: string
}

export interface DeviceBundleBuild {
  /** The text `wear sync` writes into the platform projects. */
  code: string
  /**
   * Development bundles only: the content id the first line of `code`
   * declares as `__WEAR_BUNDLE_ID__`, and the maps of the two stages.
   */
  contentId?: string
  maps?: DeviceBundleMaps
  /**
   * Development bundles only: esbuild's output before the lowering, which
   * `maps.bundle` describes and `maps.lowering` maps the lowered text to.
   */
  stage1?: string
  /** esbuild's warnings, with positions in the developer's files. */
  warnings?: Message[]
  /**
   * With `engines`: what the lowered text uses that one of those engines
   * lacks (`checkEngineSupport`), and the classes the lowering cannot keep
   * (`classLowering`, warnings). An `error` means the engine refuses the
   * script; the caller decides whether to write it.
   */
  engine?: EngineFinding[]
}

/**
 * Lines a development bundle carries in front of the lowered text (the line
 * that declares its content id); a position of the bundle is this many lines
 * further down than the same position of the lowered text the maps describe.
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
 * The id of a development bundle: a hash of the lowered text and of the two
 * maps. The maps are part of it because two builds can print the same text
 * from sources whose lines differ (a blank line, a comment), and a position
 * must never be read through the map of the other one. A counter would not do:
 * it starts over when the server restarts while the app keeps running.
 */
const contentIdOf = (lowered: string, maps: DeviceBundleMaps): string =>
  createHash('sha256')
    .update(lowered)
    .update('\0')
    .update(maps.bundle)
    .update('\0')
    .update(maps.lowering)
    .digest('hex')
    .slice(0, 16)

const SOURCE_MAP_COMMENT = /\/\/# sourceMappingURL=[^\r\n]*\s*$/

/**
 * The engines the bundle is checked against: those of the platforms the
 * project has added, as its configuration chooses them (`wearos.engine`),
 * with the name of each in the findings.
 */
export function projectEngineCheck(projectDir: string): {
  engines: EngineName[]
  labels: Partial<Record<EngineName, string>>
} {
  const platforms = addedPlatforms(projectDir)
  const config = loadConfig(projectDir)
  return { engines: enginesFor(platforms, config), labels: engineLabels(platforms, config) }
}

/**
 * The device bundle: the app bundled with esbuild, lowered to ES5 and, for a
 * release, minified. It is what `wear sync` writes into the platform
 * projects and what `wear dev` hands to a running debug build; it is built
 * from the source and touches no file. `entry` defaults to the project's
 * app entry.
 *
 * A development bundle also returns the source maps of its two stages and
 * starts with one line that declares its content id, which the app reports in
 * its developer-tools events so tools know which maps belong to the script.
 * A release bundle is the same text as ever and has neither.
 * `minify: false` leaves a release bundle unminified: the lowered text, as
 * a scenario file of a test run is evaluated.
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
  const withMap = {
    sourcemap: 'external' as const,
    sourcesContent: false,
    outfile: path.join(root, 'app.js'),
  }
  const stage1 = {
    entryPoints: [entry],
    bundle: true,
    format: 'iife' as const,
    platform: 'neutral' as const,
    // Stage 1 of 2: esbuild bundles and strips ES2018+ (optional chaining,
    // nullish coalescing). It cannot lower const/destructuring/default
    // parameters to ES5, so stage 2 below finishes the job.
    target: 'es2017',
    mainFields: ['module', 'main'],
    // A package's ES module build (the `module` export condition of the
    // wear.js packages), so the bundler drops what the app does not use and
    // the code that only a `__WEAR_DEV__` build reaches. A CommonJS module is
    // bundled whole. `module` also applies to `require`, so a package that is
    // both imported and required is bundled once.
    conditions: ['module'],
    define: bundleDefine(dev, dev ? devCapabilities(projectDir) : undefined),
    // The helpers of the class transform of stage 2 (lowering.ts). In the
    // banner, esbuild's map counts their lines.
    banner: { js: WEAR_LOWERING_HELPERS },
    absWorkingDir: root,
    logLevel: 'silent' as const,
  }
  const bundle = buildSync({ ...stage1, ...(dev ? withMap : {}), write: false })
  const bundleText = bundle.outputFiles.find(file => !file.path.endsWith('.map'))?.text ?? ''
  const bundleMap = bundle.outputFiles.find(file => file.path.endsWith('.map'))?.text
  const transpiled = lowerToEs5(bundleText, { sourceMap: dev })
  const lowered = dev
    ? transpiled.outputText.replace(SOURCE_MAP_COMMENT, '')
    : transpiled.outputText
  const maps: DeviceBundleMaps | undefined = dev
    ? { bundle: bundleMap ?? '', lowering: transpiled.sourceMapText ?? '' }
    : undefined
  // The lowered text is what the engines parse (minifying changes no
  // syntax), so it is checked against what the added platforms' engines lack.
  // The classes the lowering left as they were are warnings for every engine:
  // the same ES5 script goes to each. They are placed through esbuild's map,
  // which a release build makes only when there is one to place.
  const unloweredMap = (): string | undefined => {
    if (maps) return maps.bundle
    const again = buildSync({ ...stage1, ...withMap, write: false })
    const text = again.outputFiles.find(file => !file.path.endsWith('.map'))?.text
    return text === bundleText
      ? again.outputFiles.find(file => file.path.endsWith('.map'))?.text
      : undefined
  }
  const engine =
    options.engines !== undefined
      ? {
          engine: [
            ...checkEngineSupport(lowered, {
              engines: options.engines,
              labels: options.labels,
              maps,
            }),
            ...unloweredFindings(bundleText, transpiled.unlowered, unloweredMap),
          ],
        }
      : {}
  // Stage 3, release bundles only: minify. The engines parse the script on
  // every launch. Stage 1 already left out the modules that only development
  // builds reach; minifying removes the empty `if (false)` branches that
  // remain. Development bundles stay readable so error positions are useful.
  if (!maps) {
    if (options.minify === false) {
      return { code: lowered, warnings: bundle.warnings, ...engine }
    }
    return {
      code: transformSync(lowered, { minify: true, target: 'es5', legalComments: 'none' }).code,
      warnings: bundle.warnings,
      ...engine,
    }
  }
  const contentId = contentIdOf(lowered, maps)
  return {
    code: bundleIdLine(contentId) + lowered,
    contentId,
    maps,
    stage1: bundleText,
    warnings: bundle.warnings,
    ...engine,
  }
}

/** The classes the lowering left as they were, as warnings at their place in the developer's source. */
function unloweredFindings(
  bundleText: string,
  unlowered: readonly UnloweredClass[],
  bundleMap: () => string | undefined,
): EngineFinding[] {
  if (unlowered.length === 0) return []
  const map = bundleMap()
  return unlowered.map((found): EngineFinding => ({
    level: 'warning',
    ...locateBeforeLowering(bundleText, map, found, found.message),
  }))
}

/**
 * Stage 2 of the device bundle: lower esbuild's output to ES5 with tsc.
 * Rhino 1.7.15 (Wear OS) rejects ES2015 syntax even at VERSION_ES6 — default
 * and destructured parameters fail to parse with "missing formal parameter"
 * (https://mozilla.github.io/rhino/compat/engines.html). One ES5 bundle ships
 * to every shell; QuickJS (watchOS) executes ES5 identically.
 *
 * The class transform (`classLowering`) runs before the compiler's own
 * transforms, so that subclasses of `Error` and `Array` and `super`
 * properties keep their behaviour; the classes it cannot lower are returned
 * in `unlowered`. Its helpers are in the bundle's banner
 * (`WEAR_LOWERING_HELPERS`).
 */
export function lowerToEs5(
  bundleText: string,
  options: { sourceMap?: boolean } = {},
): ts.TranspileOutput & { unlowered: UnloweredClass[] } {
  const unlowered: UnloweredClass[] = []
  const output = ts.transpileModule(bundleText, {
    fileName: 'app.js',
    transformers: { before: [classLowering(unlowered)] },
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
      ...(options.sourceMap ? { sourceMap: true } : {}),
    },
  })
  return { ...output, unlowered }
}

/** The text of the device bundle; see `buildDeviceBundleDetailed`. */
export function buildDeviceBundle(
  projectDir: string,
  options: { dev?: boolean; entry?: string } = {},
): string {
  return buildDeviceBundleDetailed(projectDir, options).code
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

  // The one bundle goes to every added platform, so it is checked against
  // the engines of all of them, whichever platform this sync writes.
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
  const appJs = build.code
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
    writeIfChanged(path.join(platformDir, definition.appAssetDir, 'app.js'), appJs)

    results.push({
      platform: name,
      bundleBytes: Buffer.byteLength(appJs),
      refreshed: [...shell.written, ...shell.created, ...shell.removed],
      assets: { count: assets.files.length, bytes: assets.bytes, skipped: assets.skipped },
      shellWarnings: shell.warnings,
      engineWarnings,
      lockChanges,
    })
  }
  return results
}
