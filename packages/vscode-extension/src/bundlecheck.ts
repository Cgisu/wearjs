import * as path from 'path'
import type { RunResult } from './devices'
import type { DiagnosticSpec } from './findings'
import { CONFIG_FILE } from './project'
import { readJsonOutput } from './output'

/**
 * Bundle diagnostics: `wear sync --check --json` builds the bundle that
 * `wear sync` would write and prints `{ errors, warnings }`. The rules about
 * what the watch engines can run live in the CLI; this module only places
 * its messages.
 */

/** One entry of `errors` or `warnings`; line and column are 1-based. */
export interface BundleProblem {
  message: string
  /** Relative to the project directory. */
  file?: string
  line?: number
  column?: number
  length?: number
}

export type BundleCheckOutput =
  { ok: true; errors: BundleProblem[]; warnings: BundleProblem[] } | { ok: false; message: string }

export const CHECK_LABEL = 'wear sync --check --json'

const optional = (value: unknown, type: 'string' | 'number'): boolean =>
  value === undefined || typeof value === type

const hasProblemShape = (value: unknown): value is BundleProblem => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const problem = value as Record<string, unknown>
  return (
    typeof problem.message === 'string' &&
    optional(problem.file, 'string') &&
    optional(problem.line, 'number') &&
    optional(problem.column, 'number') &&
    optional(problem.length, 'number')
  )
}

export const parseBundleCheck = (result: RunResult): BundleCheckOutput => {
  const output = readJsonOutput(result, CHECK_LABEL)
  if (!output.ok) {
    return output
  }
  const value = output.value as { errors?: unknown; warnings?: unknown } | null
  if (!Array.isArray(value?.errors) || !Array.isArray(value?.warnings)) {
    return { ok: false, message: `${CHECK_LABEL} did not print { errors, warnings }.` }
  }
  if (!value.errors.every(hasProblemShape) || !value.warnings.every(hasProblemShape)) {
    return { ok: false, message: `${CHECK_LABEL} printed entries in an unexpected shape.` }
  }
  return { ok: true, errors: value.errors, warnings: value.warnings }
}

export interface PlacedProblems {
  /** Diagnostics by absolute file path. */
  files: Map<string, DiagnosticSpec[]>
  /** Problems without a file, as lines for the output channel. */
  unplaced: string[]
}

const toIndex = (value: number | undefined): number =>
  value === undefined ? 0 : Math.max(0, Math.floor(value) - 1)

/** Place each problem at its file, line and column; those without a file are returned as text. */
export const bundleDiagnostics = (
  check: { errors: readonly BundleProblem[]; warnings: readonly BundleProblem[] },
  projectDir: string,
): PlacedProblems => {
  const files = new Map<string, DiagnosticSpec[]>()
  const unplaced: string[] = []
  const place = (problem: BundleProblem, severity: DiagnosticSpec['severity']): void => {
    if (problem.file === undefined || problem.file === '') {
      unplaced.push(`${severity}: ${problem.message}`)
      return
    }
    const file = path.resolve(projectDir, problem.file)
    const line = toIndex(problem.line)
    const character = toIndex(problem.column)
    const length = Math.max(0, Math.floor(problem.length ?? 0))
    const list = files.get(file) ?? []
    list.push({
      range: { start: { line, character }, end: { line, character: character + length } },
      severity,
      message: problem.message,
    })
    files.set(file, list)
  }
  check.errors.forEach(problem => place(problem, 'error'))
  check.warnings.forEach(problem => place(problem, 'warning'))
  return { files, unplaced }
}

/** `appDir` of a `wear.config.json` text; `app` (the CLI's default for `wear init`) otherwise. */
export const readAppDir = (configText: string | undefined): string => {
  try {
    const appDir = (JSON.parse(configText ?? '') as { appDir?: unknown } | null)?.appDir
    return typeof appDir === 'string' && appDir.trim() !== '' ? appDir : 'app'
  } catch {
    return 'app'
  }
}

/** Extensions of files the bundler reads from the app directory. */
export const SOURCE_EXTENSIONS: readonly string[] = [
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.json',
]

const isInside = (file: string, dir: string): boolean => {
  const relative = path.relative(dir, file)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * Whether saving `file` should check the bundle: a source file under the app
 * directory, not in `node_modules`, and neither `wear.config.json` nor a file
 * of the generated `platforms/` projects (which an `appDir` of `.` would
 * otherwise include).
 */
export const isAppSource = (file: string, projectDir: string, appDir: string): boolean => {
  if (!isInside(file, path.resolve(projectDir, appDir))) {
    return false
  }
  const segments = path.relative(projectDir, file).split(/[\\/]/)
  if (
    segments.includes('node_modules') ||
    segments[0] === 'platforms' ||
    segments.join('/') === CONFIG_FILE
  ) {
    return false
  }
  return SOURCE_EXTENSIONS.includes(path.extname(file).toLowerCase())
}
