/**
 * A hand-written stand-in for the `vscode` module, which the editor provides at
 * run time. It implements only what the extension uses and records the calls
 * the tests inspect. The test configuration maps the module name `vscode` to
 * this file.
 */

export class EventEmitter<T> {
  private listeners: ((value: T) => void)[] = []
  event = (listener: (value: T) => void): { dispose(): void } => {
    this.listeners.push(listener)
    return { dispose: () => undefined }
  }
  fire(value: T): void {
    for (const listener of this.listeners) {
      listener(value)
    }
  }
  dispose(): void {
    this.listeners = []
  }
}

export class CodeActionKind {
  static readonly QuickFix = new CodeActionKind('quickfix')
  constructor(public readonly value: string) {}
}

export class CodeAction {
  diagnostics?: Diagnostic[]
  isPreferred?: boolean
  command?: { command: string; title: string; arguments?: unknown[] }
  constructor(
    public title: string,
    public kind?: CodeActionKind,
  ) {}
}

export class CodeLens {
  constructor(
    public range: Range,
    public command?: { title: string; command: string; tooltip?: string; arguments?: unknown[] },
  ) {}
}

export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}

export enum TreeItemCheckboxState {
  Unchecked = 0,
  Checked = 1,
}

export class MarkdownString {
  constructor(public value = '') {}
}

export class TreeItem {
  description?: string
  tooltip?: string | MarkdownString
  iconPath?: unknown
  contextValue?: string
  id?: string
  checkboxState?: TreeItemCheckboxState
  accessibilityInformation?: { label: string }
  constructor(
    public label: string,
    public collapsibleState: TreeItemCollapsibleState = TreeItemCollapsibleState.None,
  ) {}
}

export class ThemeIcon {
  constructor(public id: string) {}
}

export class ThemeColor {
  constructor(public id: string) {}
}

export enum StatusBarAlignment {
  Left = 1,
  Right = 2,
}

export enum ViewColumn {
  Beside = -2,
  One = 1,
}

export enum ShellQuoting {
  Escape = 1,
  Strong = 2,
  Weak = 3,
}

export class ShellExecution {
  constructor(
    public command: unknown,
    public args: unknown[],
    public options?: { cwd?: string },
  ) {}
}

export enum TaskScope {
  Global = 1,
  Workspace = 2,
}

export class Task {
  constructor(
    public definition: { type: string; [key: string]: unknown },
    public scope: unknown,
    public name: string,
    public source: string,
    public execution: ShellExecution,
  ) {}
}

export class Uri {
  private constructor(private readonly text: string) {}
  static parse(text: string): Uri {
    return new Uri(text)
  }
  static file(fsPath: string): Uri {
    return new Uri(`file://${fsPath}`)
  }
  get scheme(): string {
    return this.text.split(':')[0]
  }
  get fsPath(): string {
    return this.text.replace(/^file:\/\//, '')
  }
  toString(): string {
    return this.text
  }
}

export class Position {
  constructor(
    public line: number,
    public character: number,
  ) {}
}

export class Range {
  start: Position
  end: Position
  constructor(start: Position, end: Position)
  constructor(startLine: number, startCharacter: number, endLine: number, endCharacter: number)
  constructor(...args: (number | Position)[]) {
    if (args[0] instanceof Position && args[1] instanceof Position) {
      this.start = args[0]
      this.end = args[1]
    } else {
      const [startLine, startCharacter, endLine, endCharacter] = args as number[]
      this.start = new Position(startLine, startCharacter)
      this.end = new Position(endLine, endCharacter)
    }
  }
}

/** The replacements of a workspace edit, as the tests read them. */
export class WorkspaceEdit {
  readonly replacements: { uri: Uri; range: Range; text: string }[] = []
  replace(uri: Uri, range: Range, text: string): void {
    this.replacements.push({ uri, range, text })
  }
}

export enum DiagnosticSeverity {
  Error = 0,
  Warning = 1,
  Information = 2,
  Hint = 3,
}

export class Diagnostic {
  source?: string
  code?: string | number
  constructor(
    public range: Range,
    public message: string,
    public severity: DiagnosticSeverity = DiagnosticSeverity.Error,
  ) {}
}

/** A diagnostic collection that keeps its entries by URI text, for the tests to read. */
export class DiagnosticCollection {
  readonly entries = new Map<string, Diagnostic[]>()
  disposed = false
  constructor(public readonly name: string) {}
  set(uri: Uri, diagnostics: readonly Diagnostic[]): void {
    this.entries.set(uri.toString(), [...diagnostics])
  }
  delete(uri: Uri): void {
    this.entries.delete(uri.toString())
  }
  get(uri: Uri): readonly Diagnostic[] | undefined {
    return this.entries.get(uri.toString())
  }
  clear(): void {
    this.entries.clear()
  }
  dispose(): void {
    this.disposed = true
    this.entries.clear()
  }
}

/** The part of a text document the extension reads. */
export interface TextDocumentLike {
  uri: Uri
  getText(): string
}

/** A document whose text is `text`, at the file path `fsPath`. */
export const document = (fsPath: string, text = ''): TextDocumentLike => ({
  uri: Uri.file(fsPath),
  getText: () => text,
})

const offsetIn = (text: string, position: Position): number => {
  const lines = text.split('\n')
  let offset = 0
  for (let line = 0; line < position.line; line++) {
    offset += lines[line].length + 1
  }
  return offset + position.character
}

/** An open document that `workspace.applyEdit` changes and `save` records. */
export class EditableDocument implements TextDocumentLike {
  saved = 0
  constructor(
    public uri: Uri,
    public text: string,
    public isDirty = false,
  ) {}
  getText(): string {
    return this.text
  }
  positionAt(offset: number): Position {
    const before = this.text.slice(0, offset).split('\n')
    return new Position(before.length - 1, before[before.length - 1].length)
  }
  async save(): Promise<boolean> {
    this.saved++
    this.isDirty = false
    return true
  }
  apply(range: Range, text: string): void {
    this.text =
      this.text.slice(0, offsetIn(this.text, range.start)) +
      text +
      this.text.slice(offsetIn(this.text, range.end))
    this.isDirty = true
  }
}

/** What the tests read back: everything registered or executed through the stub. */
export const calls = {
  commands: [] as string[],
  tasks: [] as Task[],
  contexts: [] as [string, unknown][],
  statusMessages: [] as string[],
  panels: [] as {
    viewType: string
    title: string
    options: unknown
    showOptions: unknown
    webview: FakeWebview
    panel: { title: string; disposed: boolean }
  }[],
  /** Documents shown with `window.showTextDocument`. */
  shownDocuments: [] as { uri: Uri; options: unknown }[],
  treeViews: [] as string[],
  quickPicks: [] as unknown[],
  collections: [] as DiagnosticCollection[],
  watchers: [] as string[],
  edits: [] as WorkspaceEdit[],
  errors: [] as string[],
  executed: [] as { id: string; args: unknown[] }[],
  statusItems: [] as { name: string; text: string; tooltip?: string; visible: boolean }[],
  information: [] as string[],
  terminals: [] as { options: { name: string; cwd: string }; sent: string[]; shown: boolean }[],
  /** The data provider of each tree view, in the order of `treeViews`. */
  devicesProviders: [] as unknown[],
  lensProviders: [] as { selector: unknown; provider: unknown }[],
  actionProviders: [] as { selector: unknown; provider: unknown; metadata?: unknown }[],
  /** Output channels by name, with their lines and how often each was shown. */
  channels: [] as { name: string; lines: string[]; shown: number }[],
  inputBoxes: [] as unknown[],
  /** The configurations `debug.startDebugging` was asked to start. */
  debugConfigurations: [] as unknown[],
  /** The options of each `window.showSaveDialog`. */
  saveDialogs: [] as { defaultUri?: Uri; filters?: unknown; saveLabel?: string; title?: string }[],
  /** Files written with `workspace.fs.writeFile`. */
  writes: [] as { uri: Uri; text: string }[],
}

/** A webview: its page, and the messages its page posts, which a test can send. */
export interface FakeWebview {
  html: string
  cspSource: string
  asWebviewUri(uri: Uri): Uri
  onDidReceiveMessage(listener: (message: unknown) => unknown): { dispose(): unknown }
  /** Deliver a message as the page would post it; resolves when the listeners have run. */
  post(message: unknown): Promise<void>
  /** Messages the extension posted to the page. */
  posted: unknown[]
  postMessage(message: unknown): Promise<boolean>
}

const makeWebview = (): FakeWebview => {
  const listeners: ((message: unknown) => unknown)[] = []
  return {
    html: '',
    cspSource: 'vscode-webview://fake',
    asWebviewUri: (uri: Uri) => Uri.parse(`vscode-webview://fake${uri.fsPath}`),
    onDidReceiveMessage: listener => {
      listeners.push(listener)
      return { dispose: () => void listeners.splice(listeners.indexOf(listener), 1) }
    },
    post: async message => {
      await Promise.all(listeners.map(listener => listener(message)))
    },
    posted: [],
    postMessage(message) {
      this.posted.push(message)
      return Promise.resolve(true)
    },
  }
}

export const settings: Record<string, unknown> = {}
export const state = {
  workspaceFolders: undefined as { uri: Uri; name: string; index: number }[] | undefined,
  activeFile: undefined as string | undefined,
  findFiles: [] as Uri[],
  quickPickAnswer: undefined as unknown,
  isTrusted: true,
  textDocuments: [] as TextDocumentLike[],
  /** What `workspace.openTextDocument` returns, by file path. */
  documents: new Map<string, EditableDocument>(),
  openDialogAnswer: undefined as Uri[] | undefined,
  /** What `window.showSaveDialog` returns. */
  saveDialogAnswer: undefined as Uri | undefined,
  inputBoxAnswer: undefined as string | undefined,
  informationAnswer: undefined as string | undefined,
  /** Whether the tree views report themselves as visible. */
  treeVisible: false,
}

/** Listeners registered for workspace events; `fire` calls them as the editor would. */
export const listeners = {
  open: [] as ((document: TextDocumentLike) => void)[],
  save: [] as ((document: TextDocumentLike) => void)[],
  checkbox: [] as ((event: { items: [unknown, TreeItemCheckboxState][] }) => unknown)[],
  taskStart: [] as ((event: { execution: { task: Task } }) => void)[],
  taskEnd: [] as ((event: { execution: { task: Task }; exitCode?: number }) => unknown)[],
  debugEnd: [] as ((session: { type: string; name: string }) => void)[],
}

/** Command handlers by id, so `commands.executeCommand` can call them. */
export const handlers = new Map<string, (...args: unknown[]) => unknown>()

export const reset = (): void => {
  calls.commands.length = 0
  calls.tasks.length = 0
  calls.contexts.length = 0
  calls.statusMessages.length = 0
  calls.panels.length = 0
  calls.treeViews.length = 0
  calls.quickPicks.length = 0
  calls.debugConfigurations.length = 0
  listeners.debugEnd.length = 0
  calls.collections.length = 0
  calls.watchers.length = 0
  calls.edits.length = 0
  calls.errors.length = 0
  calls.executed.length = 0
  calls.statusItems.length = 0
  calls.information.length = 0
  calls.terminals.length = 0
  calls.lensProviders.length = 0
  calls.actionProviders.length = 0
  calls.channels.length = 0
  calls.inputBoxes.length = 0
  calls.shownDocuments.length = 0
  state.informationAnswer = undefined
  state.treeVisible = false
  calls.devicesProviders.length = 0
  listeners.open.length = 0
  listeners.save.length = 0
  listeners.checkbox.length = 0
  listeners.taskStart.length = 0
  listeners.taskEnd.length = 0
  handlers.clear()
  for (const key of Object.keys(settings)) {
    delete settings[key]
  }
  state.workspaceFolders = undefined
  state.activeFile = undefined
  state.findFiles = []
  state.quickPickAnswer = undefined
  state.isTrusted = true
  state.textDocuments = []
  state.documents.clear()
  state.openDialogAnswer = undefined
  state.saveDialogAnswer = undefined
  calls.saveDialogs.length = 0
  calls.writes.length = 0
  state.inputBoxAnswer = undefined
}

const disposable = { dispose: () => undefined }

export const commands = {
  registerCommand: (id: string, handler?: (...args: unknown[]) => unknown): { dispose(): void } => {
    calls.commands.push(id)
    if (handler) {
      handlers.set(id, handler)
    }
    return disposable
  },
  executeCommand: async (id: string, ...args: unknown[]): Promise<unknown> => {
    if (id === 'setContext') {
      calls.contexts.push([String(args[0]), args[1]])
      return undefined
    }
    calls.executed.push({ id, args })
    return handlers.get(id)?.(...args)
  },
}

export const tasks = {
  executeTask: async (task: Task): Promise<{ task: Task }> => {
    calls.tasks.push(task)
    return { task }
  },
  onDidStartTaskProcess: (listener: (event: { execution: { task: Task } }) => void) => {
    listeners.taskStart.push(listener)
    return disposable
  },
  onDidEndTaskProcess: (
    listener: (event: { execution: { task: Task }; exitCode?: number }) => unknown,
  ) => {
    listeners.taskEnd.push(listener)
    return disposable
  },
  onDidEndTask: () => disposable,
}

const watcher = (pattern: string) => {
  calls.watchers.push(pattern)
  return {
    onDidCreate: () => disposable,
    onDidChange: () => disposable,
    onDidDelete: () => disposable,
    dispose: () => undefined,
  }
}

export const debug = {
  startDebugging: async (_folder: unknown, configuration: unknown): Promise<boolean> => {
    calls.debugConfigurations.push(configuration)
    return true
  },
  onDidTerminateDebugSession: (listener: (session: { type: string; name: string }) => void) => {
    listeners.debugEnd.push(listener)
    return disposable
  },
}

export const env = {
  asExternalUri: async (uri: Uri): Promise<Uri> => uri,
}

export const workspace = {
  get workspaceFolders() {
    return state.workspaceFolders
  },
  getConfiguration: (section: string) => ({
    get: <T>(key: string, fallback?: T): T | undefined =>
      (settings[`${section}.${key}`] as T | undefined) ?? fallback,
  }),
  findFiles: async (): Promise<Uri[]> => state.findFiles,
  get isTrusted() {
    return state.isTrusted
  },
  get textDocuments() {
    return state.textDocuments
  },
  onDidOpenTextDocument: (listener: (document: TextDocumentLike) => void) => {
    listeners.open.push(listener)
    return disposable
  },
  onDidSaveTextDocument: (listener: (document: TextDocumentLike) => void) => {
    listeners.save.push(listener)
    return disposable
  },
  onDidChangeWorkspaceFolders: () => disposable,
  onDidChangeConfiguration: () => disposable,
  createFileSystemWatcher: watcher,
  openTextDocument: async (uri: Uri): Promise<EditableDocument> => {
    const found = state.documents.get(uri.fsPath)
    if (!found) {
      throw new Error(`no document ${uri.fsPath}`)
    }
    return found
  },
  fs: {
    writeFile: async (uri: Uri, content: Uint8Array): Promise<void> => {
      calls.writes.push({ uri, text: Buffer.from(content).toString('utf8') })
    },
  },
  /** Relative to the first workspace folder when inside it, else the whole path. */
  asRelativePath: (uri: Uri): string => {
    const root = state.workspaceFolders?.[0]?.uri.fsPath
    return root !== undefined && uri.fsPath.startsWith(`${root}/`)
      ? uri.fsPath.slice(root.length + 1)
      : uri.fsPath
  },
  applyEdit: async (edit: WorkspaceEdit): Promise<boolean> => {
    calls.edits.push(edit)
    // From the end, so the earlier ranges stay where they were.
    for (const { uri, range, text } of [...edit.replacements].reverse()) {
      state.documents.get(uri.fsPath)?.apply(range, text)
    }
    return true
  },
}

export const languages = {
  createDiagnosticCollection: (name: string): DiagnosticCollection => {
    const collection = new DiagnosticCollection(name)
    calls.collections.push(collection)
    return collection
  },
  registerCodeLensProvider: (selector: unknown, provider: unknown) => {
    calls.lensProviders.push({ selector, provider })
    return disposable
  },
  registerCodeActionsProvider: (selector: unknown, provider: unknown, metadata?: unknown) => {
    calls.actionProviders.push({ selector, provider, metadata })
    return disposable
  },
}

const makeStatusItem = () => ({
  text: '',
  tooltip: '' as string | undefined,
  name: '',
  command: '' as string | undefined,
  backgroundColor: undefined as ThemeColor | undefined,
  visible: false,
  show() {
    this.visible = true
  },
  hide() {
    this.visible = false
  },
  dispose: () => undefined,
})

export const window = {
  get activeTextEditor() {
    return state.activeFile
      ? { document: { uri: Uri.parse(`file://${state.activeFile}`) } }
      : undefined
  },
  createOutputChannel: (name: string) => {
    const channel = { name, lines: [] as string[], shown: 0 }
    calls.channels.push(channel)
    return {
      append: (text: string) => void channel.lines.push(text),
      appendLine: (line: string) => void channel.lines.push(line),
      show: () => {
        channel.shown++
      },
      dispose: () => undefined,
    }
  },
  createTreeView: (id: string, options: { treeDataProvider: unknown }) => {
    calls.treeViews.push(id)
    calls.devicesProviders.push(options.treeDataProvider)
    return {
      visible: state.treeVisible,
      onDidChangeVisibility: () => disposable,
      onDidChangeCheckboxState: (
        listener: (event: { items: [unknown, TreeItemCheckboxState][] }) => unknown,
      ) => {
        listeners.checkbox.push(listener)
        return disposable
      },
      dispose: () => undefined,
    }
  },
  createStatusBarItem: () => {
    const item = makeStatusItem()
    calls.statusItems.push(item)
    return item
  },
  createWebviewPanel: (viewType: string, title: string, showOptions: unknown, options: unknown) => {
    const webview = makeWebview()
    const panel = { title, disposed: false }
    calls.panels.push({ viewType, title, showOptions, options, webview, panel })
    return {
      webview,
      get title() {
        return panel.title
      },
      set title(value: string) {
        panel.title = value
      },
      onDidDispose: () => disposable,
      reveal: () => undefined,
      dispose: () => {
        panel.disposed = true
      },
    }
  },
  showQuickPick: async (items: unknown[]): Promise<unknown> => {
    calls.quickPicks.push(items)
    return state.quickPickAnswer
  },
  showErrorMessage: async (message: string) => {
    calls.errors.push(message)
    return undefined
  },
  showOpenDialog: async (): Promise<Uri[] | undefined> => state.openDialogAnswer,
  showSaveDialog: async (options: {
    defaultUri?: Uri
    filters?: unknown
    saveLabel?: string
    title?: string
  }): Promise<Uri | undefined> => {
    calls.saveDialogs.push(options)
    return state.saveDialogAnswer
  },
  createTerminal: (options: { name: string; cwd: string }) => {
    const terminal = { options, sent: [] as string[], shown: false }
    calls.terminals.push(terminal)
    return {
      show: () => {
        terminal.shown = true
      },
      sendText: (text: string) => {
        terminal.sent.push(text)
      },
    }
  },
  showInputBox: async (options?: {
    validateInput?: (value: string) => string | undefined
  }): Promise<string | undefined> => {
    calls.inputBoxes.push(options)
    const answer = state.inputBoxAnswer
    return answer !== undefined && options?.validateInput?.(answer) === undefined
      ? answer
      : undefined
  },
  showWarningMessage: async () => undefined,
  showTextDocument: async (uri: Uri, options?: unknown) => {
    calls.shownDocuments.push({ uri, options })
    return {}
  },
  showInformationMessage: async (message: string) => {
    calls.information.push(message)
    return state.informationAnswer
  },
  setStatusBarMessage: (message: string) => {
    calls.statusMessages.push(message)
    return disposable
  },
}
