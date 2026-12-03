import * as vscode from 'vscode'
import { DIAGNOSTICS_NAME } from './diagnostics'
import type { ConfigFinding, FixFile } from './findings'
import { quickFixes, rangesTouch } from './quickfix'
import { findScreens } from './screens'

/** Command of a quick fix; its argument is a `FixArgument`. */
export const APPLY_FIX_COMMAND = 'wear.applyFix'
/** Command of a Preview lens; its argument is a `ScreenArgument`. */
export const PREVIEW_SCREEN_COMMAND = 'wear.previewScreen'

export interface FixArgument {
  /** The `wear.config.json` the fix is for. */
  file: string
  findingId: string
  /** The finding's path as JSON, to tell apart findings that share an id. */
  path: string
  /** Which of the finding's alternatives; absent for the first or only one. */
  index?: number
}

export interface ScreenArgument {
  file: string
  screenId: string
  needsParams: boolean
}

export const isFixArgument = (value: unknown): value is FixArgument =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as FixArgument).file === 'string' &&
  typeof (value as FixArgument).findingId === 'string' &&
  typeof (value as FixArgument).path === 'string' &&
  ((value as FixArgument).index === undefined ||
    (Number.isInteger((value as FixArgument).index) && ((value as FixArgument).index ?? 0) >= 0))

export const isScreenArgument = (value: unknown): value is ScreenArgument =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as ScreenArgument).file === 'string' &&
  typeof (value as ScreenArgument).screenId === 'string' &&
  typeof (value as ScreenArgument).needsParams === 'boolean'

/** The key of a finding among the others of its file. */
export const findingKey = (finding: Pick<ConfigFinding, 'path'>): string =>
  JSON.stringify(finding.path ?? [])

/**
 * Quick fixes on `wear.config.json`: one per finding of the last `wear doctor
 * --json` run that carries edits, at the finding's key, titled with its fix,
 * and one per alternative of a finding that offers several, titled with the
 * alternative. Choosing one runs `wear.applyFix`, which makes the edits on the
 * current text of each file they change.
 */
export class ConfigFixProvider implements vscode.CodeActionProvider {
  static readonly metadata: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
  }

  constructor(
    private readonly findingsFor: (file: string) => readonly ConfigFinding[] | undefined,
    /** Reads a file next to the given `wear.config.json` (package.json). */
    private readonly otherText: (configFile: string, file: FixFile) => string | undefined = () =>
      undefined,
  ) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const findings = this.findingsFor(document.uri.fsPath)
    if (!findings || document.uri.scheme !== 'file') {
      return []
    }
    const requested = {
      start: { line: range.start.line, character: range.start.character },
      end: { line: range.end.line, character: range.end.character },
    }
    const configFile = document.uri.fsPath
    return quickFixes(findings, document.getText(), file => this.otherText(configFile, file))
      .filter(fix => rangesTouch(fix.range, requested))
      .map((fix, index) => {
        const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix)
        action.diagnostics = context.diagnostics.filter(
          diagnostic =>
            diagnostic.source === DIAGNOSTICS_NAME &&
            diagnostic.code === fix.findingId &&
            diagnostic.range.start.line === fix.range.start.line &&
            diagnostic.range.start.character === fix.range.start.character,
        )
        // Of alternatives, none is preferred: the developer chooses.
        action.isPreferred = index === 0 && !fix.alternative
        const argument: FixArgument = {
          file: document.uri.fsPath,
          findingId: fix.findingId,
          path: findingKey(fix),
          ...(fix.index > 0 ? { index: fix.index } : {}),
        }
        action.command = { command: APPLY_FIX_COMMAND, title: fix.title, arguments: [argument] }
        return action
      })
  }
}

/** Languages whose files can hold `defineApp`. */
export const LENS_LANGUAGES: readonly string[] = [
  'javascript',
  'typescript',
  'javascriptreact',
  'typescriptreact',
]

/**
 * A "Preview" lens above each screen of `defineApp` in the app's source
 * files, or "Preview (needs params)" for a screen that expects route params.
 */
export class ScreenLensProvider implements vscode.CodeLensProvider {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeCodeLenses = this.changed.event

  constructor(
    private readonly deps: {
      enabled(): boolean
      /** Whether the file is a source file of a project's app directory. */
      isAppFile(file: string): boolean
    },
  ) {}

  /** Ask the editor for the lenses again (the setting changed). */
  refresh(): void {
    this.changed.fire()
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (
      !this.deps.enabled() ||
      document.uri.scheme !== 'file' ||
      !this.deps.isAppFile(document.uri.fsPath)
    ) {
      return []
    }
    const text = document.getText()
    if (!text.includes('defineApp')) {
      return []
    }
    return findScreens(text).map(screen => {
      const at = document.positionAt(screen.offset)
      const argument: ScreenArgument = {
        file: document.uri.fsPath,
        screenId: screen.id,
        needsParams: screen.needsParams,
      }
      return new vscode.CodeLens(new vscode.Range(at, at), {
        title: screen.needsParams ? 'Preview (needs params)' : 'Preview',
        tooltip: `Show the ${screen.id} screen in the wear.js preview`,
        command: PREVIEW_SCREEN_COMMAND,
        arguments: [argument],
      })
    })
  }

  dispose(): void {
    this.changed.dispose()
  }
}
