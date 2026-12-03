import type { ConfigFinding, FindingEdit, FindingFix, FixFile } from './findings'
import { applyEdits, removeValueEdits, setValueEdits } from './jsonedit'
import type { EditResult, TextEdit } from './jsonedit'
import { locateKeyPath } from './jsonpath'
import type { KeyPath, TextPosition, TextRange } from './jsonpath'

/** A quick fix as data; the code action provider turns it into a `vscode.CodeAction`. */
export interface QuickFix {
  /** The finding's fix text, without its final period. */
  title: string
  findingId: string
  /** The finding's key path, which tells apart findings that share an id. */
  path: KeyPath
  /** Where the finding's diagnostic is. */
  range: TextRange
  /**
   * The keys the fix changes, as dotted paths; a key of another file is
   * prefixed with the file name and a colon (`package.json:dependencies.x`).
   */
  keys: string[]
  /** Which of the finding's alternatives this is; 0 for a finding with one fix. */
  index: number
  /** Whether the finding offers other ways to fix it, so none of them is the preferred one. */
  alternative: boolean
}

/** Reads a file next to `wear.config.json`; undefined when it is missing or unreadable. */
export type OtherFileText = (file: FixFile) => string | undefined

export type FixResult = { ok: true; edit: TextEdit | undefined } | { ok: false; reason: string }

const keysOf = (edit: FindingEdit): string[] => edit.path.map(String)

const keyName = (edit: FindingEdit): string =>
  `${edit.file !== undefined ? `${edit.file}:` : ''}${keysOf(edit).join('.')}`

/** The edits for one change, on the text as the changes before it left it. */
const editsFor = (text: string, edit: FindingEdit): EditResult =>
  'remove' in edit
    ? removeValueEdits(text, keysOf(edit))
    : setValueEdits(text, keysOf(edit), edit.value)

/**
 * One replacement that carries out `edits` in order on `text`: each change is
 * made with the minimal JSON edit on the text the one before produced, and
 * the result is the span between the first and the last character that
 * differ. Undefined when nothing changes (the fix is already there).
 */
export const fixEdit = (text: string, edits: readonly FindingEdit[]): FixResult => {
  let fixed = text
  for (const edit of edits) {
    const result = editsFor(fixed, edit)
    if (!result.ok) {
      return result
    }
    fixed = applyEdits(fixed, result.edits)
  }
  if (fixed === text) {
    return { ok: true, edit: undefined }
  }
  let start = 0
  while (start < text.length && start < fixed.length && text[start] === fixed[start]) start++
  let end = 0
  while (
    end < text.length - start &&
    end < fixed.length - start &&
    text[text.length - 1 - end] === fixed[fixed.length - 1 - end]
  ) {
    end++
  }
  return {
    ok: true,
    edit: {
      offset: start,
      length: text.length - end - start,
      text: fixed.slice(start, fixed.length - end),
    },
  }
}

const title = (fix: string): string => fix.trim().replace(/\.$/, '')

/**
 * The ways to carry out a finding's fix: its alternatives, or its single
 * `edits` titled with its fix text; none when it has neither.
 */
export const fixOptions = (finding: ConfigFinding): FindingFix[] => {
  if (finding.fixes && finding.fixes.length > 0) {
    return finding.fixes.map(fix => ({ title: title(fix.title), edits: fix.edits }))
  }
  return finding.edits && finding.edits.length > 0
    ? [{ title: title(finding.fix), edits: finding.edits }]
    : []
}

/** One file's part of a fix: the replacement on that file's text. */
export interface FileFix {
  /** Undefined for `wear.config.json`. */
  file: FixFile | undefined
  edit: TextEdit
}

export type PlanResult = { ok: true; changes: FileFix[] } | { ok: false; reason: string }

/**
 * The replacements that carry out `edits`, one per file that changes: the
 * edits of each file are made in order on that file's text. A fix whose
 * other file cannot be read cannot be made. No change at all is an empty list.
 */
export const planFix = (
  configText: string,
  edits: readonly FindingEdit[],
  otherText: OtherFileText,
): PlanResult => {
  const files = [...new Set(edits.map(edit => edit.file))]
  const changes: FileFix[] = []
  for (const file of files) {
    const text = file === undefined ? configText : otherText(file)
    if (text === undefined) {
      return { ok: false, reason: `${file ?? 'wear.config.json'} could not be read.` }
    }
    const result = fixEdit(
      text,
      edits.filter(edit => edit.file === file),
    )
    if (!result.ok) {
      return result
    }
    if (result.edit) {
      changes.push({ file, edit: result.edit })
    }
  }
  return { ok: true, changes }
}

const noOtherFiles: OtherFileText = () => undefined

/**
 * The quick fixes for `text`, one per way of fixing a finding whose edits
 * apply and change something: a finding's single `edits`, or each of its
 * alternatives. The findings the schema reports are offered too, though the
 * extension shows no diagnostic of its own for them.
 */
export const quickFixes = (
  findings: readonly ConfigFinding[],
  text: string,
  otherText: OtherFileText = noOtherFiles,
): QuickFix[] =>
  findings.flatMap(finding => {
    const options = fixOptions(finding)
    return options.flatMap((option, index) => {
      const result = planFix(text, option.edits, otherText)
      if (!result.ok || result.changes.length === 0) {
        return []
      }
      return [
        {
          title: option.title,
          findingId: finding.id,
          path: finding.path ?? [],
          range: locateKeyPath(text, finding.path ?? []),
          keys: option.edits.map(keyName),
          index,
          alternative: options.length > 1,
        },
      ]
    })
  })

const before = (a: TextPosition, b: TextPosition): boolean =>
  a.line < b.line || (a.line === b.line && a.character < b.character)

/** True when the two ranges share a position; an empty range touching the other counts. */
export const rangesTouch = (a: TextRange, b: TextRange): boolean =>
  !before(a.end, b.start) && !before(b.end, a.start)

/** Whether a fix changes a capability, after which a sync brings the platforms up to date. */
export const changesCapabilities = (fix: Pick<QuickFix, 'keys'>): boolean =>
  fix.keys.some(key => key.startsWith('capabilities.'))
