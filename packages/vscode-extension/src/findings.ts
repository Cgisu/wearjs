import type { RunResult } from './devices'
import { isJson, locateKeyPath } from './jsonpath'
import type { KeyPath, TextRange } from './jsonpath'
import { readJsonOutput } from './output'

/** A diagnostic as data; `diagnostics.ts` turns it into a `vscode.Diagnostic`. */
export interface DiagnosticSpec {
  range: TextRange
  severity: 'error' | 'warning' | 'information'
  message: string
  /** The finding id, shown beside the message. */
  code?: string
}

export type FindingLevel = 'problem' | 'warning' | 'note'

/** Files besides `wear.config.json` that a fix may change; they sit next to it. */
export const OTHER_FIX_FILES = ['package.json'] as const

export type FixFile = (typeof OTHER_FIX_FILES)[number]

/**
 * One change that a finding proposes: `value` sets the key, `remove` deletes
 * it. `file` names the file when it is not `wear.config.json`.
 */
export type FindingEdit = ({ path: KeyPath; value: unknown } | { path: KeyPath; remove: true }) & {
  file?: FixFile
}

/** One of several ways to carry out a finding's fix. */
export interface FindingFix {
  title: string
  edits: FindingEdit[]
}

/** One entry of `config` in the output of `wear doctor --json`. */
export interface ConfigFinding {
  id: string
  level: FindingLevel
  message: string
  fix: string
  path?: KeyPath
  /** The edits that carry out `fix`, in order; only on findings whose fix is mechanical. */
  edits?: FindingEdit[]
  /** Alternatives, each with its own edits, when the fix can be carried out in more than one way. */
  fixes?: FindingFix[]
}

export type DoctorOutput = { ok: true; findings: ConfigFinding[] } | { ok: false; message: string }

export const DOCTOR_LABEL = 'wear doctor --json'

/**
 * Ids the editor already reports from the `wear.config.json` schema that ships
 * with the extension: the schema forbids keys it does not describe
 * (`additionalProperties: false` at every level).
 */
export const SCHEMA_REPORTED_IDS: readonly string[] = ['unknown-config-key']

const LEVELS: readonly string[] = ['problem', 'warning', 'note']

const isKeyPath = (value: unknown): value is KeyPath =>
  Array.isArray(value) &&
  value.every(segment => typeof segment === 'string' || typeof segment === 'number')

const hasFindingShape = (value: unknown): value is ConfigFinding => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const finding = value as Record<string, unknown>
  return (
    typeof finding.id === 'string' &&
    typeof finding.level === 'string' &&
    typeof finding.message === 'string' &&
    typeof finding.fix === 'string' &&
    (finding.path === undefined || isKeyPath(finding.path))
  )
}

/**
 * The configuration findings of `wear doctor --json` (`{ tools, config }`).
 * The toolchain checks are left out: they are about the machine, not the file.
 * A finding at a level this extension does not know (a newer CLI) is left out.
 */
export const parseDoctor = (result: RunResult): DoctorOutput => {
  const output = readJsonOutput(result, DOCTOR_LABEL)
  if (!output.ok) {
    return output
  }
  const config = (output.value as { config?: unknown } | null)?.config
  if (!Array.isArray(config)) {
    return { ok: false, message: `${DOCTOR_LABEL} did not print { tools, config }.` }
  }
  if (!config.every(hasFindingShape)) {
    return { ok: false, message: `${DOCTOR_LABEL} printed findings in an unexpected shape.` }
  }
  return {
    ok: true,
    findings: config
      .filter(finding => LEVELS.includes(finding.level))
      .map(finding => {
        const { edits, fixes, ...rest } = finding as ConfigFinding & {
          edits?: unknown
          fixes?: unknown
        }
        const parsedEdits = parseEdits(edits)
        const parsedFixes = parseFixes(fixes)
        return {
          ...rest,
          ...(parsedEdits ? { edits: parsedEdits } : {}),
          ...(parsedFixes ? { fixes: parsedFixes } : {}),
        }
      }),
  }
}

const isEditShape = (value: unknown): value is FindingEdit => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const edit = value as Record<string, unknown>
  // An edit of a file this extension does not know (a newer CLI) is not one it applies.
  const knownFile =
    edit.file === undefined || (OTHER_FIX_FILES as readonly unknown[]).includes(edit.file)
  if (!knownFile || !isKeyPath(edit.path) || edit.path.length === 0) {
    return false
  }
  // Keys only: an array index is not an edit this extension makes.
  if (!edit.path.every(segment => typeof segment === 'string')) {
    return false
  }
  return edit.remove === true ? !('value' in edit) : 'value' in edit && !('remove' in edit)
}

/**
 * The edits of a finding, when every one of them has a shape this extension
 * applies; otherwise none, since part of a fix is not the fix. They never
 * make the finding itself unreadable.
 */
const parseEdits = (value: unknown): FindingEdit[] | undefined =>
  Array.isArray(value) && value.length > 0 && value.every(isEditShape)
    ? value.map(edit => ({
        ...('remove' in edit
          ? { path: [...edit.path], remove: true as const }
          : { path: [...edit.path], value: edit.value }),
        ...(edit.file !== undefined ? { file: edit.file } : {}),
      }))
    : undefined

/**
 * The alternatives of a finding that this extension can carry out, in order:
 * each needs a title and edits that all have a known shape. An alternative
 * that does not is left out; the others stay.
 */
const parseFixes = (value: unknown): FindingFix[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined
  }
  const fixes = value.flatMap((fix: unknown): FindingFix[] => {
    if (typeof fix !== 'object' || fix === null) {
      return []
    }
    const { title, edits } = fix as { title?: unknown; edits?: unknown }
    const parsed = parseEdits(edits)
    return typeof title === 'string' && title.trim() !== '' && parsed
      ? [{ title, edits: parsed }]
      : []
  })
  return fixes.length > 0 ? fixes : undefined
}

const SEVERITY: Record<FindingLevel, DiagnosticSpec['severity']> = {
  problem: 'error',
  warning: 'warning',
  note: 'information',
}

/**
 * Diagnostics on `wear.config.json` for the findings, placed with `text`, the
 * file as the editor has it. Left out: the findings the schema already
 * reports, and `config-invalid` when the text is not JSON at all (the editor
 * marks the syntax error itself).
 */
export const configDiagnostics = (
  findings: readonly ConfigFinding[],
  text: string,
): DiagnosticSpec[] => {
  const json = isJson(text)
  return findings
    .filter(finding => !SCHEMA_REPORTED_IDS.includes(finding.id))
    .filter(finding => json || finding.id !== 'config-invalid')
    .map(finding => ({
      range: locateKeyPath(text, finding.path ?? []),
      severity: SEVERITY[finding.level],
      message: `${finding.message}\nfix: ${finding.fix}`,
      code: finding.id,
    }))
}
