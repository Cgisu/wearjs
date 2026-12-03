import * as path from 'path'
import * as vscode from 'vscode'
import { readAppDir, isAppSource, bundleDiagnostics, parseBundleCheck } from './bundlecheck'
import { buildInvocation, doctorJsonCommand, syncCheckCommand } from './cli'
import type { Runner } from './devices'
import { configDiagnostics, parseDoctor } from './findings'
import type { ConfigFinding, DiagnosticSpec } from './findings'
import { CONFIG_FILE, nearestProject, projectOfConfigFile } from './project'
import { RunQueue } from './runqueue'
import type { RunContext, Timers } from './runqueue'

export const DIAGNOSTICS_NAME = 'wear'

export interface DiagnosticsDeps {
  run: Runner
  /** The `wearjs.cliCommand` setting, read at each run. */
  cliSetting: () => string
  /** One line to the output channel. */
  log: (line: string) => void
  hasConfig: (dir: string) => boolean
  /** A file's text, or undefined when it cannot be read. */
  readFile: (file: string) => string | undefined
  delayMs?: number
  timers?: Timers
}

const SEVERITY: Record<DiagnosticSpec['severity'], vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  information: vscode.DiagnosticSeverity.Information,
}

const toDiagnostic = (spec: DiagnosticSpec): vscode.Diagnostic => {
  const { start, end } = spec.range
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(start.line, start.character, end.line, end.character),
    spec.message,
    SEVERITY[spec.severity],
  )
  diagnostic.source = DIAGNOSTICS_NAME
  if (spec.code !== undefined) {
    diagnostic.code = spec.code
  }
  return diagnostic
}

/**
 * Problems from the CLI in the Problems panel: `wear doctor --json` on
 * `wear.config.json` when it is opened or saved, and `wear sync --check --json`
 * at the positions in the app's source when a file of the app directory is
 * saved. One collection, named `wear`; each part removes only the entries it
 * set. Nothing runs in an untrusted workspace, and a CLI that fails or prints
 * something else is reported in the output channel, not in a popup.
 */
export class WearDiagnostics implements vscode.Disposable {
  readonly collection: vscode.DiagnosticCollection
  private readonly queue: RunQueue
  private readonly subscriptions: vscode.Disposable[] = []
  /** The source files that have bundle diagnostics, by project directory. */
  private readonly sourceFiles = new Map<string, Set<string>>()
  /** The last failure logged for a run, so a CLI that keeps failing is logged once. */
  private readonly lastFailure = new Map<string, string>()
  /** The findings of the last doctor run, by `wear.config.json` path, for the quick fixes. */
  private readonly findings = new Map<string, ConfigFinding[]>()

  constructor(private readonly deps: DiagnosticsDeps) {
    this.collection = vscode.languages.createDiagnosticCollection(DIAGNOSTICS_NAME)
    this.queue = new RunQueue(deps.delayMs ?? 400, deps.timers)
    this.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument(document => this.opened(document)),
      vscode.workspace.onDidSaveTextDocument(document => this.saved(document)),
    )
  }

  /** Review the configurations that are already open. */
  start(): void {
    for (const document of vscode.workspace.textDocuments) {
      this.opened(document)
    }
  }

  /** The findings of the last `wear doctor --json` for a `wear.config.json`, when it succeeded. */
  findingsFor(configFile: string): readonly ConfigFinding[] | undefined {
    return this.findings.get(configFile)
  }

  /** Resolves when no run waits or runs; for tests. */
  whenIdle(): Promise<void> {
    return this.queue.whenIdle()
  }

  dispose(): void {
    this.queue.dispose()
    this.subscriptions.forEach(subscription => subscription.dispose())
    this.collection.dispose()
  }

  private folders(): { name: string; fsPath: string }[] {
    return (vscode.workspace.workspaceFolders ?? []).map(folder => ({
      name: folder.name,
      fsPath: folder.uri.fsPath,
    }))
  }

  private configProject(document: Pick<vscode.TextDocument, 'uri'>): string | undefined {
    if (document.uri.scheme !== 'file') {
      return undefined
    }
    return projectOfConfigFile(this.folders(), document.uri.fsPath)?.dir
  }

  private opened(document: Pick<vscode.TextDocument, 'uri'>): void {
    const dir = this.configProject(document)
    if (dir !== undefined) {
      this.requestDoctor(dir)
    }
  }

  private saved(document: Pick<vscode.TextDocument, 'uri'>): void {
    if (document.uri.scheme !== 'file') {
      return
    }
    const configDir = this.configProject(document)
    if (configDir !== undefined) {
      this.requestDoctor(configDir)
      return
    }
    const file = document.uri.fsPath
    const project = nearestProject(this.folders(), file, this.deps.hasConfig)
    if (!project) {
      return
    }
    const appDir = readAppDir(this.deps.readFile(path.join(project.dir, CONFIG_FILE)))
    if (isAppSource(file, project.dir, appDir)) {
      this.requestCheck(project.dir)
    }
  }

  private requestDoctor(dir: string): void {
    if (vscode.workspace.isTrusted) {
      this.queue.request(`doctor:${dir}`, context => this.runDoctor(dir, context))
    }
  }

  private requestCheck(dir: string): void {
    if (vscode.workspace.isTrusted) {
      this.queue.request(`check:${dir}`, context => this.runCheck(dir, context))
    }
  }

  private failed(key: string, message: string): void {
    if (this.lastFailure.get(key) !== message) {
      this.lastFailure.set(key, message)
      this.deps.log(`[wear.js] ${message}`)
    }
  }

  /** The text the editor shows for a file: the open document's, else the file's. */
  private textOf(file: string): string {
    const open = vscode.workspace.textDocuments.find(document => document.uri.fsPath === file)
    return open ? open.getText() : (this.deps.readFile(file) ?? '')
  }

  private async runDoctor(dir: string, context: RunContext): Promise<void> {
    const result = await this.deps.run(
      buildInvocation(this.deps.cliSetting(), doctorJsonCommand()),
      dir,
    )
    if (context.isStale()) {
      return
    }
    const file = path.join(dir, CONFIG_FILE)
    const uri = vscode.Uri.file(file)
    const output = parseDoctor(result)
    if (!output.ok) {
      this.failed(`doctor:${dir}`, output.message)
      this.collection.delete(uri)
      this.findings.delete(file)
      return
    }
    this.lastFailure.delete(`doctor:${dir}`)
    this.findings.set(file, output.findings)
    this.collection.set(
      uri,
      configDiagnostics(output.findings, this.textOf(file)).map(toDiagnostic),
    )
  }

  private async runCheck(dir: string, context: RunContext): Promise<void> {
    const result = await this.deps.run(
      buildInvocation(this.deps.cliSetting(), syncCheckCommand()),
      dir,
    )
    if (context.isStale()) {
      return
    }
    const previous = this.sourceFiles.get(dir) ?? new Set<string>()
    const output = parseBundleCheck(result)
    if (!output.ok) {
      this.failed(`check:${dir}`, output.message)
      previous.forEach(file => this.collection.delete(vscode.Uri.file(file)))
      this.sourceFiles.delete(dir)
      return
    }
    this.lastFailure.delete(`check:${dir}`)
    const placed = bundleDiagnostics(output, dir)
    for (const file of previous) {
      if (!placed.files.has(file)) {
        this.collection.delete(vscode.Uri.file(file))
      }
    }
    for (const [file, specs] of placed.files) {
      this.collection.set(vscode.Uri.file(file), specs.map(toDiagnostic))
    }
    this.sourceFiles.set(dir, new Set(placed.files.keys()))
    for (const line of placed.unplaced) {
      this.deps.log(`[wear.js] wear sync --check: ${line}`)
    }
  }
}
