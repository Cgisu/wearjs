import type { ConfigFinding, FindingEdit } from './findings'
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
  /** The keys the fix changes, as dotted paths. */
  keys: string[]
}

export type FixResult = { ok: true; edit: TextEdit | undefined } | { ok: false; reason: string }

const keysOf = (edit: FindingEdit): string[] => edit.path.map(String)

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
 * The quick fixes for `text`, one per finding that carries edits which apply
 * to it and change something. The findings the schema reports are offered
 * too, though the extension shows no diagnostic of its own for them.
 */
export const quickFixes = (findings: readonly ConfigFinding[], text: string): QuickFix[] =>
  findings.flatMap(finding => {
    const edits = finding.edits
    if (!edits || edits.length === 0) {
      return []
    }
    const result = fixEdit(text, edits)
    if (!result.ok || result.edit === undefined) {
      return []
    }
    return [
      {
        title: title(finding.fix),
        findingId: finding.id,
        path: finding.path ?? [],
        range: locateKeyPath(text, finding.path ?? []),
        keys: edits.map(edit => keysOf(edit).join('.')),
      },
    ]
  })

const before = (a: TextPosition, b: TextPosition): boolean =>
  a.line < b.line || (a.line === b.line && a.character < b.character)

/** True when the two ranges share a position; an empty range touching the other counts. */
export const rangesTouch = (a: TextRange, b: TextRange): boolean =>
  !before(a.end, b.start) && !before(b.end, a.start)

/** Whether a fix changes a capability, after which a sync brings the platforms up to date. */
export const changesCapabilities = (fix: Pick<QuickFix, 'keys'>): boolean =>
  fix.keys.some(key => key.startsWith('capabilities.'))
