import * as fs from 'fs'
import * as path from 'path'
import { extractInlineSourceMap, parseSourceMap } from '../source-map'
import type { SourceMapIndex } from '../source-map'
import { BUNDLE_ID_LINES } from './sync'
import type { DeviceBundleMaps } from './sync'

/**
 * Where a position of the dev bundle comes from in the developer's source.
 * Paths are never absolute: a project file is relative to the project, a
 * package file is `<package name>/<path inside it>`.
 */
export interface ResolvedFrame {
  file: string
  line: number
  /** Absent when the engine gave a line only (Rhino, on Wear OS). */
  column?: number
  name?: string
  inProject: boolean
}

export interface FramePosition {
  url: string
  line: number
  column: number
}

export const MAX_RESOLVE_FRAMES = 100

const toPosix = (value: string): string => value.split(path.sep).join('/')

const isInside = (root: string, target: string): boolean => {
  const relative = path.relative(root, target)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

const NODE_MODULES = 'node_modules'

/** `@scope/pkg/rest` or `pkg/rest` from the part of a path after its last `node_modules/`. */
const packagePath = (segments: string[]): string => {
  const at = segments.lastIndexOf(NODE_MODULES)
  const rest = segments.slice(at + 1)
  return rest.join('/')
}

/**
 * Name the file a source map entry points to. `source` is as the map lists it
 * (relative to `projectDir` for an esbuild bundle).
 */
export function describeSource(
  source: string,
  projectDir: string,
  packageNameOf: (dir: string) => string | undefined = packageNameFromDisk,
): { file: string; inProject: boolean } {
  // Virtual modules (`<stdin>`, `(disabled):...`, URLs) are not files.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source) || /^[<(]/.test(source)) {
    return {
      file: Array.from(source)
        .filter(char => char.charCodeAt(0) > 0x1f && char !== '\x7f')
        .join(''),
      inProject: false,
    }
  }
  const absolute = path.resolve(projectDir, source)
  // The project may be reached through a link (a temporary directory on macOS);
  // the bundler names files by their real location.
  let realRoot = projectDir
  try {
    realRoot = fs.realpathSync(projectDir)
  } catch {
    // The project directory is gone; the given path is all there is.
  }
  for (const root of [projectDir, realRoot]) {
    if (isInside(root, absolute)) {
      const inside = toPosix(path.relative(root, absolute))
      return inside.split('/').includes(NODE_MODULES)
        ? { file: packagePath(inside.split('/')), inProject: false }
        : { file: inside, inProject: true }
    }
  }
  const segments = toPosix(absolute).split('/')
  if (segments.includes(NODE_MODULES)) {
    return { file: packagePath(segments), inProject: false }
  }
  // A package linked from another directory (a workspace): name it by its package.json.
  let dir = path.dirname(absolute)
  for (let depth = 0; depth < 12; depth++) {
    const name = packageNameOf(dir)
    if (name !== undefined) {
      return { file: `${name}/${toPosix(path.relative(dir, absolute))}`, inProject: false }
    }
    const parent = path.dirname(dir)
    if (parent === dir) {
      break
    }
    dir = parent
  }
  return { file: path.basename(absolute), inProject: false }
}

function packageNameFromDisk(dir: string): string | undefined {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      name?: unknown
    }
    return typeof manifest.name === 'string' && manifest.name !== '' ? manifest.name : undefined
  } catch {
    return undefined
  }
}

export interface FrameResolver {
  /** Answers for positions of the bundle; `null` for any it cannot place. */
  resolve(
    positions: readonly FramePosition[],
    isBundleUrl: (url: string) => boolean,
  ): (ResolvedFrame | null)[]
  /** Project files the bundle was made from, relative to the project. */
  projectFiles(): ReadonlySet<string>
}

const lineLengths = (code: string): number[] => code.split('\n').map(line => line.length)

/**
 * A resolver for one bundle: its source map (the inline one of the bundle, or
 * one passed in), the length of each generated line so a column past the end
 * of its line has no answer, and the project the paths are relative to.
 */
export function createFrameResolver(
  code: string,
  projectDir: string,
  map?: SourceMapIndex,
  packageNameOf?: (dir: string) => string | undefined,
): FrameResolver {
  const index =
    map ??
    (() => {
      const text = extractInlineSourceMap(code)
      return text === undefined ? undefined : parseSourceMap(text)
    })()
  const lengths = lineLengths(code)
  const described = new Map<string, { file: string; inProject: boolean }>()
  const describe = (source: string): { file: string; inProject: boolean } => {
    let found = described.get(source)
    if (!found) {
      found = describeSource(source, projectDir, packageNameOf)
      described.set(source, found)
    }
    return found
  }
  let files: Set<string> | undefined
  return {
    resolve(positions, isBundleUrl) {
      return positions.slice(0, MAX_RESOLVE_FRAMES).map(position => {
        if (
          index === undefined ||
          typeof position !== 'object' ||
          position === null ||
          typeof position.url !== 'string' ||
          !isBundleUrl(position.url) ||
          !Number.isInteger(position.line) ||
          !Number.isInteger(position.column) ||
          position.line < 1 ||
          position.column < 1 ||
          position.line > lengths.length ||
          // Columns count from 1; the end of the line itself is the last valid position.
          position.column > lengths[position.line - 1] + 1
        ) {
          return null
        }
        const original = index.lookup(position.line, position.column)
        if (!original) {
          return null
        }
        const { file, inProject } = describe(original.source)
        return {
          file,
          line: original.line,
          column: original.column,
          ...(original.name === undefined ? {} : { name: original.name }),
          inProject,
        }
      })
    },
    projectFiles() {
      if (!files) {
        files = new Set<string>()
        for (const source of index?.sources ?? []) {
          const { file, inProject } = describe(source)
          if (inProject) {
            files.add(file)
          }
        }
      }
      return files
    },
  }
}

// Chromium (`at fn (url:L:C)`, `at url:L:C`) and WebKit or Gecko (`fn@url:L:C`).
const STACK_LOCATION = /(https?:\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/

/** The script positions of a browser stack, in order. Other lines are skipped. */
export function parseStackPositions(stack: string, limit = MAX_RESOLVE_FRAMES): FramePosition[] {
  const found: FramePosition[] = []
  for (const line of stack.split(/\r?\n/)) {
    const match = STACK_LOCATION.exec(line.trim())
    if (match) {
      found.push({ url: match[1], line: Number(match[2]), column: Number(match[3]) })
      if (found.length >= limit) {
        break
      }
    }
  }
  return found
}

/** The first frame of the stack that is in the developer's own source. */
export function firstProjectFrame(
  stack: string,
  resolver: FrameResolver,
  isBundleUrl: (url: string) => boolean,
): ResolvedFrame | undefined {
  return (
    resolver
      .resolve(parseStackPositions(stack), isBundleUrl)
      .find(frame => frame !== null && frame.inProject) ?? undefined
  )
}

/** A position in the script of a device, as its engine prints it. */
export interface DeviceFramePosition {
  /** The script name the engine printed (`app.js`). */
  file: string
  line: number
  /** Absent for an engine that prints lines only. */
  column?: number
}

export interface DeviceFrameResolver {
  /** Answers for positions of the bundle; `null` for any it cannot place. */
  resolve(positions: readonly unknown[]): (ResolvedFrame | null)[]
  /** Project files the bundle was made from, relative to the project. */
  projectFiles(): ReadonlySet<string>
}

/**
 * The names under which the shells evaluate the app's script: watchOS uses
 * `app.js` for the built-in script and for a reloaded one; Wear OS uses
 * `app/app.js` for the built-in asset and `app.js` after a reload. Any other
 * name (`devchannel.js`, `<eval>`, `native`) is not the bundle.
 */
export const isDeviceScriptName = (file: unknown): boolean =>
  file === 'app.js' || file === 'app/app.js'

/**
 * A resolver for one development device bundle, through its two maps: a
 * position of the bundle is moved up past the line that declares its id, read
 * in the lowering's map (lowered text to esbuild output) and then in esbuild's
 * (esbuild output to the developer's file).
 *
 * With a line and no column, the answer is the source line of the first
 * mapping of that line of the bundle, left to right, that both maps carry back
 * to a source file. Each statement of the lowered text starts with a mapping,
 * so on the line of a statement that is the statement's own source line; no
 * column is given because the engine did not give one.
 */
export function createDeviceFrameResolver(
  build: {
    code: string
    maps: DeviceBundleMaps
    /**
     * Lines in front of the lowered text: the id line, and in the recording
     * form of a build the recorder's lines too. Default BUNDLE_ID_LINES.
     */
    leadingLines?: number
  },
  projectDir: string,
  packageNameOf?: (dir: string) => string | undefined,
): DeviceFrameResolver {
  // The maps are read on the first question, not when the build is kept.
  // A build of the `stage1` form has no lowering: its text is esbuild's output.
  type Indexes = { lowering: SourceMapIndex | undefined; bundle: SourceMapIndex }
  let parsed: Indexes | null | undefined
  const maps = (): Indexes | null => {
    if (parsed === undefined) {
      const lowering =
        build.maps.lowering === undefined ? undefined : parseSourceMap(build.maps.lowering)
      const bundle = parseSourceMap(build.maps.bundle)
      parsed =
        bundle && (build.maps.lowering === undefined || lowering) ? { lowering, bundle } : null
    }
    return parsed
  }
  let lengths: number[] | undefined
  const described = new Map<string, { file: string; inProject: boolean }>()
  const describe = (source: string): { file: string; inProject: boolean } => {
    let found = described.get(source)
    if (!found) {
      found = describeSource(source, projectDir, packageNameOf)
      described.set(source, found)
    }
    return found
  }
  const place = (
    original: { source: string; line: number; column: number; name?: string },
    withColumn: boolean,
  ): ResolvedFrame => {
    const { file, inProject } = describe(original.source)
    return {
      file,
      line: original.line,
      ...(withColumn ? { column: original.column } : {}),
      ...(original.name === undefined ? {} : { name: original.name }),
      inProject,
    }
  }
  const resolveOne = (position: unknown): ResolvedFrame | null => {
    const found = maps()
    if (
      found === null ||
      typeof position !== 'object' ||
      position === null ||
      !isDeviceScriptName((position as DeviceFramePosition).file)
    ) {
      return null
    }
    const { line, column } = position as DeviceFramePosition
    if (!Number.isInteger(line) || line < 1) {
      return null
    }
    lengths ??= lineLengths(build.code)
    // The line that declares the id, and a recorder, are not in the lowered text.
    const lowered = line - (build.leadingLines ?? BUNDLE_ID_LINES)
    if (line > lengths.length || lowered < 1) {
      return null
    }
    if (column === undefined) {
      if (found.lowering === undefined) {
        const first = found.bundle.onLine(lowered)[0]
        return first ? place(first, false) : null
      }
      for (const mapping of found.lowering.onLine(lowered)) {
        const original = found.bundle.lookup(mapping.line, mapping.column)
        if (original) {
          return place(original, false)
        }
      }
      return null
    }
    if (!Number.isInteger(column) || column < 1 || column > lengths[line - 1] + 1) {
      return null
    }
    const step = found.lowering ? found.lowering.lookup(lowered, column) : { line: lowered, column }
    const original = step && found.bundle.lookup(step.line, step.column)
    return original ? place(original, true) : null
  }
  let files: Set<string> | undefined
  return {
    resolve: positions => positions.slice(0, MAX_RESOLVE_FRAMES).map(resolveOne),
    projectFiles() {
      if (!files) {
        files = new Set<string>()
        for (const source of maps()?.bundle.sources ?? []) {
          const { file, inProject } = describe(source)
          if (inProject) {
            files.add(file)
          }
        }
      }
      return files
    },
  }
}

// QuickJS: `at fn (app.js:12:5)`, `at <anonymous> (app.js:12:5)`, `at app.js:12:5`;
// Rhino: `at app.js:12`, `at app.js:12 (fn)`. Frames such as `at map (native)` have no position.
const NAMED_LOCATION = /^at\s+(?:\S.*?\s+)?\(([^\s()]+?):(\d+)(?::(\d+))?\)$/
const PLAIN_LOCATION = /^at\s+([^\s()]+?):(\d+)(?::(\d+))?(?:\s+\(.*\))?$/

/** The script positions of a stack that QuickJS or Rhino printed, in order. */
export function parseDeviceStackPositions(
  stack: string,
  limit = MAX_RESOLVE_FRAMES,
): DeviceFramePosition[] {
  const found: DeviceFramePosition[] = []
  for (const text of stack.split(/\r?\n/)) {
    const line = text.trim()
    const match = NAMED_LOCATION.exec(line) ?? PLAIN_LOCATION.exec(line)
    if (match) {
      found.push({
        file: match[1],
        line: Number(match[2]),
        ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
      })
      if (found.length >= limit) {
        break
      }
    }
  }
  return found
}

/** The first frame of a device stack that is in the developer's own source. */
export function firstDeviceProjectFrame(
  stack: string,
  resolver: DeviceFrameResolver,
): ResolvedFrame | undefined {
  return (
    resolver.resolve(parseDeviceStackPositions(stack)).find(frame => frame?.inProject) ?? undefined
  )
}

/** `file:line:column`, or `file:line` when there is no column. */
export const describePosition = (frame: ResolvedFrame): string =>
  `${frame.file}:${frame.line}${frame.column === undefined ? '' : `:${frame.column}`}`
