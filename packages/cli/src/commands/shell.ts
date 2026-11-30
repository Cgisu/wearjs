import * as fs from 'fs'
import * as path from 'path'
import { writeFileEnsuring } from '../fsutil'
import type { PlatformContext, PlatformDefinition } from '../platforms'
import { cliVersion } from '../version'

/** Where a platform records the files the CLI generated into it. */
export const GENERATED_LIST = '.wear/generated.json'

interface GeneratedList {
  cliVersion: string
  files: string[]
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
}

/** Resolve a platform-relative path, refusing anything that escapes the directory. */
const inside = (platformDir: string, relative: string): string | undefined => {
  const target = path.resolve(platformDir, relative)
  const rel = path.relative(platformDir, target)
  return rel === '' || rel.startsWith('..') || path.isAbsolute(rel) ? undefined : target
}

/** Write only when the bytes differ, so untouched files keep their mtime. */
export function writeIfChanged(file: string, content: string | Buffer): boolean {
  const next = typeof content === 'string' ? Buffer.from(content) : content
  try {
    if (fs.readFileSync(file).equals(next)) {
      return false
    }
  } catch {
    // Missing or unreadable: fall through and write.
  }
  writeFileEnsuring(file, next)
  return true
}

function readPreviousList(platformDir: string): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(platformDir, GENERATED_LIST), 'utf8')) as
      Partial<GeneratedList> | undefined
    return Array.isArray(raw?.files) ? raw.files.filter(f => typeof f === 'string') : []
  } catch {
    return []
  }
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
 * Managed files are rewritten when their content changed; scaffold files
 * are written once, when missing (on `add`, or on a later sync for a
 * platform generated before the file existed), and never overwritten.
 * Files recorded by the previous run but no longer generated are deleted;
 * nothing outside that record is ever deleted.
 */
export function applyShell(
  ctx: PlatformContext,
  definition: PlatformDefinition,
  options: { fresh: boolean },
): ShellResult {
  const { platformDir } = ctx
  const generated = definition.generate(ctx)
  const previous = readPreviousList(platformDir)

  const written: string[] = []
  const created: string[] = []
  const managed: string[] = []
  for (const file of generated) {
    const target = inside(platformDir, file.path)
    if (!target) {
      throw new Error(`Generated path "${file.path}" escapes the platform directory`)
    }
    if (file.scaffold) {
      if (options.fresh || !fs.existsSync(target)) {
        writeFileEnsuring(target, file.content)
        created.push(file.path)
      }
      continue
    }
    managed.push(file.path)
    if (writeIfChanged(target, file.content)) {
      written.push(file.path)
    }
  }

  const keep = new Set(managed)
  const removed: string[] = []
  for (const stale of previous) {
    const target = keep.has(stale) ? undefined : inside(platformDir, stale)
    if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
      fs.unlinkSync(target)
      removed.push(stale)
      pruneEmptyDirs(platformDir, path.dirname(target))
    }
  }

  const list: GeneratedList = { cliVersion: cliVersion(), files: [...managed].sort() }
  writeIfChanged(path.join(platformDir, GENERATED_LIST), `${JSON.stringify(list, null, 2)}\n`)

  return { files: generated.map(f => f.path), written, created, removed }
}
