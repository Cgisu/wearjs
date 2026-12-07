import * as fs from 'fs'
import * as path from 'path'
import type { Message } from 'esbuild'
import { CONFIG_FILE } from '../config'
import type { BundleForm, EngineFinding, EngineName } from '../engine-facts'
import { lockIsStale, LOCK_FILE } from '../plugins/lock'
import { buildDeviceBundleDetailed, projectBundlePlan, projectEngineCheck } from './sync'
import type { DeviceBundleBuild } from './sync'

/**
 * `wear sync --check`: build the bundle `wear sync` would write, through the
 * same stages, and report what the bundler found, what the engines of the
 * added platforms lack, the classes the lowering cannot keep, and a
 * `wear-plugins.lock.json` that `wear sync` would change, instead of
 * writing it. Nothing in the project changes
 * and no platform has to exist.
 */

/** One message of the check, at the place in the developer's source it is about. */
export interface BundleProblem {
  message: string
  /** Relative to the project directory, with `/` separators. Absent when no file is known. */
  file?: string
  /** 1-based line. */
  line?: number
  /** 1-based column, in UTF-16 code units (as editors count). */
  column?: number
  /** Characters the message covers on that line, 0 for a point. */
  length?: number
}

export interface BundleCheck {
  /** Each one stops `wear sync`. */
  errors: BundleProblem[]
  /** The bundle builds, but the code may not run as written on the watch engines. */
  warnings: BundleProblem[]
}

type Located = Pick<Message, 'text' | 'location'>

/** UTF-16 length of the first `bytes` UTF-8 bytes of `text` (esbuild counts columns in bytes). */
const utf16Length = (text: string, bytes: number): number =>
  Buffer.from(text, 'utf8').subarray(0, Math.max(0, bytes)).toString('utf8').length

/**
 * The problem for one esbuild message. A position is kept only when it names
 * a file of the project or of its packages; a stage that works on the bundle
 * text (`<stdin>`) has no position in the developer's source.
 */
export function problemFromMessage(message: Located): BundleProblem {
  const location = message.location
  if (
    !location ||
    location.file === '' ||
    location.file.startsWith('<') ||
    (location.namespace !== '' && location.namespace !== 'file')
  ) {
    return { message: message.text }
  }
  const start = utf16Length(location.lineText, location.column)
  const end = utf16Length(location.lineText, location.column + location.length)
  return {
    message: message.text,
    file: location.file.replace(/\\/g, '/'),
    line: location.line,
    column: start + 1,
    length: Math.max(0, end - start),
  }
}

interface BuildFailureLike {
  errors: Located[]
  warnings: Located[]
}

const isBuildFailure = (error: unknown): error is BuildFailureLike =>
  typeof error === 'object' &&
  error !== null &&
  Array.isArray((error as BuildFailureLike).errors) &&
  (error as BuildFailureLike).errors.length > 0

export type BundleBuilder = (
  projectDir: string,
  options: {
    dev?: boolean
    form?: BundleForm
    engines?: readonly EngineName[]
    labels?: Partial<Record<EngineName, string>>
  },
) => DeviceBundleBuild

/** A finding of the engine check as a problem of the check: the level becomes the list it is in. */
const problemFromFinding = ({ level: _level, ...problem }: EngineFinding): BundleProblem => problem

/**
 * The record of the plugins from other packages, which "wear sync" would
 * rewrite, as an error; none for a project without `wear.config.json`, whose
 * bundle the check builds all the same. A plugin package that cannot be read
 * is an error too, as it stops the sync.
 */
const lockProblems = (projectDir: string): BundleProblem[] => {
  if (!fs.existsSync(path.join(projectDir, CONFIG_FILE))) return []
  try {
    return lockIsStale(projectDir)
      ? [
          {
            message: `${LOCK_FILE} does not record what the enabled plugins from other packages add: run "wear sync" and review the change.`,
            file: LOCK_FILE,
          },
        ]
      : []
  } catch (error) {
    return [{ message: error instanceof Error ? error.message : String(error) }]
  }
}

/**
 * Build the device bundle and collect its errors and warnings, with the
 * engine check for the platforms the project has added. An error that is not
 * the bundler's (no app entry, two entries, an invalid `wear.config.json`) is
 * one error without a position.
 */
export function checkBundle(
  projectDir: string,
  options: { dev?: boolean } = {},
  build: BundleBuilder = buildDeviceBundleDetailed,
): BundleCheck {
  try {
    const result = build(projectDir, {
      dev: options.dev,
      form: projectBundlePlan(projectDir).checkForm,
      ...projectEngineCheck(projectDir),
    })
    const engine = result.engine ?? []
    const lock = lockProblems(projectDir)
    return {
      errors: [
        ...engine.filter(finding => finding.level === 'error').map(problemFromFinding),
        ...lock,
      ],
      warnings: [
        ...(result.warnings ?? []).map(problemFromMessage),
        ...engine.filter(finding => finding.level === 'warning').map(problemFromFinding),
      ],
    }
  } catch (error) {
    if (isBuildFailure(error)) {
      return {
        errors: error.errors.map(problemFromMessage),
        warnings: (error.warnings ?? []).map(problemFromMessage),
      }
    }
    return {
      errors: [{ message: error instanceof Error ? error.message : String(error) }],
      warnings: [],
    }
  }
}

/** `file:line:column: ` in front of a located problem; nothing otherwise. */
const where = (problem: BundleProblem): string =>
  problem.file === undefined
    ? ''
    : `${problem.file}${problem.line === undefined ? '' : `:${problem.line}`}${problem.column === undefined ? '' : `:${problem.column}`}: `

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

export interface SyncCheckRun {
  /** Lines for stdout; one JSON line with `json`. */
  lines: string[]
  /** 1 when the bundle has an error; warnings do not change it. */
  exitCode: number
}

/** The output of `wear sync --check [--json]` for a check. */
export function formatBundleCheck(check: BundleCheck, { json = false } = {}): SyncCheckRun {
  const exitCode = check.errors.length > 0 ? 1 : 0
  if (json) {
    return { lines: [JSON.stringify(check)], exitCode }
  }
  const lines = [
    ...check.errors.map(problem => `${where(problem)}error: ${problem.message}`),
    ...check.warnings.map(problem => `${where(problem)}warning: ${problem.message}`),
  ]
  lines.push(
    check.errors.length > 0
      ? `The bundle has ${count(check.errors.length, 'error')} and ${count(check.warnings.length, 'warning')}; nothing was written.`
      : `The bundle builds with ${count(check.warnings.length, 'warning')}; nothing was written.`,
  )
  return { lines, exitCode }
}
