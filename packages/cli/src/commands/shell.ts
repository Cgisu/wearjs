import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { writeFileEnsuring } from '../fsutil'
import { GENERATED_MARKER_TEXT } from '../platforms/marker'
import type { PlatformContext, PlatformDefinition } from '../platforms'
import { cliVersion } from '../version'

/** Where a platform records the files the CLI generated into it. */
export const GENERATED_LIST = '.wear/generated.json'

/**
 * Where a hand-edited managed file is kept, under its own path, before
 * `wear sync` replaces it. Outside the source folders, so no build picks it
 * up; the generated .gitignore excludes it.
 */
export const ORIG_DIR = '.wear/orig'

interface GeneratedList {
  cliVersion: string
  files: string[]
  /** SHA-256 of each managed file as it was written, by path. */
  hashes?: Record<string, string>
}

export interface ShellResult {
  /** Every generated file, relative to the platform directory. */
  files: string[]
  /** Managed files written because they were new or their content changed. */
  written: string[]
  /** Scaffold files created because they were missing (never overwritten). */
  created: string[]
  /** Previously generated files deleted because they are no longer generated. */
  removed: string[]
  /** What the user should know: hand edits that were replaced, a newer CLI that generated the shell. */
  warnings: string[]
}

/** Resolve a platform-relative path, refusing anything that escapes the directory. */
const inside = (platformDir: string, relative: string): string | undefined => {
  const target = path.resolve(platformDir, relative)
  const rel = path.relative(platformDir, target)
  return rel === '' || rel.startsWith('..') || path.isAbsolute(rel) ? undefined : target
}

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

const asBuffer = (content: string | Buffer): Buffer =>
  typeof content === 'string' ? Buffer.from(content) : content

/** The content without its first line when that line is the generated marker. */
const withoutMarkerLine = (content: Buffer): Buffer => {
  const end = content.indexOf('\n')
  return end >= 0 && content.toString('utf8', 0, end).includes(GENERATED_MARKER_TEXT)
    ? content.subarray(end + 1)
    : content
}

const readOrUndefined = (file: string): Buffer | undefined => {
  try {
    return fs.readFileSync(file)
  } catch {
    return undefined
  }
}

/** Write only when the bytes differ, so untouched files keep their mtime. */
export function writeIfChanged(file: string, content: string | Buffer): boolean {
  const next = asBuffer(content)
  if (readOrUndefined(file)?.equals(next)) {
    return false
  }
  writeFileEnsuring(file, next)
  return true
}

function readPreviousList(platformDir: string): GeneratedList {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(platformDir, GENERATED_LIST), 'utf8')) as
      Partial<GeneratedList> | undefined
    const hashes: Record<string, string> = {}
    if (raw?.hashes && typeof raw.hashes === 'object') {
      for (const [file, hash] of Object.entries(raw.hashes)) {
        if (typeof hash === 'string') hashes[file] = hash
      }
    }
    return {
      cliVersion: typeof raw?.cliVersion === 'string' ? raw.cliVersion : '',
      files: Array.isArray(raw?.files) ? raw.files.filter(f => typeof f === 'string') : [],
      hashes,
    }
  } catch {
    return { cliVersion: '', files: [], hashes: {} }
  }
}

/** A version such as `0.2.0-alpha.1`: major, minor and patch, and the pre-release tag. */
export interface ParsedVersion {
  core: [number, number, number]
  pre: string | undefined
}

/** `major.minor.patch` with an optional `-pre.release` tag, or undefined when `version` is not one. */
export function parseVersion(version: string): ParsedVersion | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version.trim())
  return match
    ? { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] }
    : undefined
}

/**
 * Compares two versions such as `0.2.0` and `0.2.0-alpha.1`: negative when `a`
 * is older, positive when newer, 0 when equal or when either cannot be read.
 * A pre-release is older than its release.
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return 0
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] - right.core[i]
  }
  if (left.pre === right.pre) return 0
  if (left.pre === undefined) return 1
  if (right.pre === undefined) return -1
  const leftParts = left.pre.split('.')
  const rightParts = right.pre.split('.')
  for (let i = 0; i < Math.max(leftParts.length, rightParts.length); i += 1) {
    const x = leftParts[i]
    const y = rightParts[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/.test(x) ? Number(x) : undefined
    const ny = /^\d+$/.test(y) ? Number(y) : undefined
    if (nx !== undefined && ny !== undefined) {
      if (nx !== ny) return nx - ny
    } else if (x !== y) {
      return nx !== undefined ? -1 : ny !== undefined ? 1 : x < y ? -1 : 1
    }
  }
  return 0
}

function pruneEmptyDirs(platformDir: string, from: string): void {
  let dir = from
  while (dir !== platformDir && dir.startsWith(platformDir + path.sep)) {
    try {
      if (fs.readdirSync(dir).length > 0) {
        return
      }
      fs.rmdirSync(dir)
    } catch {
      return
    }
    dir = path.dirname(dir)
  }
}

/**
 * Bring the platform directory in line with what the CLI generates now.
 *
 * - Managed files are rewritten when their content changed. The hash of each
 *   is recorded in `.wear/generated.json`; a file whose content no longer
 *   matches its recorded hash was edited by hand, so before it is replaced a
 *   copy goes to `.wear/orig/<path>` and a warning names it. A managed file
 *   that is on the disk but not in the previous record (an app-owned file
 *   that this CLI generates) is kept there the same way, unless it is the
 *   generated text without its generated first line.
 * - Scaffold files are written once, when missing (on `add`, or on a later
 *   sync for a platform generated before the file existed), and never
 *   overwritten. A file that was managed before and is a scaffold now keeps
 *   its content, except that a copy still carrying the "generated" first line
 *   is replaced by the scaffold.
 * - Files recorded by the previous run but no longer generated are deleted;
 *   nothing outside that record, and no scaffold file, is ever deleted.
 * - A shell generated by a newer CLI than this one is synced, with a warning.
 */
export function applyShell(
  ctx: PlatformContext,
  definition: PlatformDefinition,
  options: { fresh: boolean },
): ShellResult {
  const { platformDir } = ctx
  const generated = definition.generate(ctx)
  const previous = readPreviousList(platformDir)
  const previousHashes = previous.hashes ?? {}
  const wasManaged = new Set(previous.files)
  const shown = (file: string): string => `platforms/${definition.name}/${file}`

  const warnings: string[] = []
  const running = cliVersion()
  if (previous.cliVersion && compareVersions(previous.cliVersion, running) > 0) {
    warnings.push(
      `platforms/${definition.name} was generated by wear CLI ${previous.cliVersion}, which is newer than this one ` +
        `(${running}); this sync may write older shell files. Update @wearjs/cli in this project.`,
    )
  }

  const written: string[] = []
  const created: string[] = []
  const managed: string[] = []
  const scaffolds = new Set<string>()
  const hashes: Record<string, string> = {}
  for (const file of generated) {
    const target = inside(platformDir, file.path)
    if (!target) {
      throw new Error(`Generated path "${file.path}" escapes the platform directory`)
    }
    if (file.scaffold) {
      scaffolds.add(file.path)
      const current = options.fresh ? undefined : readOrUndefined(target)
      const stillGenerated =
        current !== undefined &&
        wasManaged.has(file.path) &&
        current.toString('utf8', 0, 200).includes(GENERATED_MARKER_TEXT)
      if (current === undefined || stillGenerated) {
        writeFileEnsuring(target, file.content)
        created.push(file.path)
      }
      continue
    }
    managed.push(file.path)
    const next = asBuffer(file.content)
    const current = readOrUndefined(target)
    const recorded = previousHashes[file.path]
    if (
      !file.toolRewrites &&
      current !== undefined &&
      !current.equals(next) &&
      recorded === undefined &&
      previous.files.length > 0 &&
      !wasManaged.has(file.path) &&
      !current.equals(withoutMarkerLine(next))
    ) {
      // On the disk but not written by the last sync: a file that was the
      // app's before this CLI generated it. Kept before it is replaced,
      // unless it is the same text without the generated first line.
      writeFileEnsuring(path.join(platformDir, ORIG_DIR, file.path), current)
      warnings.push(
        `${shown(file.path)} was an app-owned file and is generated now; "wear sync" replaced it and kept ` +
          `the previous version as ${shown(`${ORIG_DIR}/${file.path}`)}. Generated files are overwritten: ` +
          'keep your own changes in a file of your own.',
      )
    } else if (
      !file.toolRewrites &&
      current !== undefined &&
      recorded !== undefined &&
      !current.equals(next) &&
      sha256(current) !== recorded
    ) {
      // Edited by hand since the last sync: keep that version before replacing it.
      writeFileEnsuring(path.join(platformDir, ORIG_DIR, file.path), current)
      warnings.push(
        `${shown(file.path)} was edited by hand; "wear sync" replaced it and kept your version as ` +
          `${shown(`${ORIG_DIR}/${file.path}`)}. Generated files are overwritten: move the change ` +
          'to an app-owned file (docs/guide/plugins.md, "Writing a native plugin").',
      )
    }
    if (current === undefined || !current.equals(next)) {
      writeFileEnsuring(target, next)
      written.push(file.path)
    }
    hashes[file.path] = sha256(next)
  }

  const keep = new Set(managed)
  const removed: string[] = []
  for (const stale of previous.files) {
    const target = keep.has(stale) || scaffolds.has(stale) ? undefined : inside(platformDir, stale)
    if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
      fs.unlinkSync(target)
      removed.push(stale)
      pruneEmptyDirs(platformDir, path.dirname(target))
    }
  }

  const sorted = [...managed].sort()
  const list: GeneratedList = {
    cliVersion: running,
    files: sorted,
    hashes: Object.fromEntries(sorted.map(file => [file, hashes[file]])),
  }
  writeIfChanged(path.join(platformDir, GENERATED_LIST), `${JSON.stringify(list, null, 2)}\n`)

  return { files: generated.map(f => f.path), written, created, removed, warnings }
}
