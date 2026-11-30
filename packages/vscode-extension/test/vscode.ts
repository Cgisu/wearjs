/**
 * A hand-written stand-in for the `vscode` module, which the editor provides at
 * run time. It implements only what the extension uses and records the calls
 * the tests inspect. Jest maps the module name `vscode` to this file.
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
}

export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}

export class TreeItem {
  description?: string
  tooltip?: string
  iconPath?: unknown
  contextValue?: string
  id?: string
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
  get fsPath(): string {
    return this.text.replace(/^file:\/\//, '')
  }
  toString(): string {
    return this.text
  }
}

/** What the tests read back: everything registered or executed through the stub. */
export const calls = {
  commands: [] as string[],
  tasks: [] as Task[],
  contexts: [] as [string, unknown][],
  statusMessages: [] as string[],
  panels: [] as { viewType: string; title: string; options: unknown; showOptions: unknown }[],
  treeViews: [] as string[],
  quickPicks: [] as unknown[],
}

export const settings: Record<string, unknown> = {}
export const state = {
  workspaceFolders: undefined as { uri: Uri; name: string; index: number }[] | undefined,
  activeFile: undefined as string | undefined,
  findFiles: [] as Uri[],
  quickPickAnswer: undefined as unknown,
}

export const reset = (): void => {
  calls.commands.length = 0
  calls.tasks.length = 0
  calls.contexts.length = 0
  calls.statusMessages.length = 0
  calls.panels.length = 0
  calls.treeViews.length = 0
  calls.quickPicks.length = 0
  for (const key of Object.keys(settings)) {
    delete settings[key]
  }
  state.workspaceFolders = undefined
  state.activeFile = undefined
  state.findFiles = []
  state.quickPickAnswer = undefined
}

const disposable = { dispose: () => undefined }

export const commands = {
  registerCommand: (id: string): { dispose(): void } => {
    calls.commands.push(id)
    return disposable
  },
  executeCommand: async (id: string, ...args: unknown[]): Promise<void> => {
    if (id === 'setContext') {
      calls.contexts.push([String(args[0]), args[1]])
    }
  },
}

export const tasks = {
  executeTask: async (task: Task): Promise<void> => {
    calls.tasks.push(task)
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
}

const makeStatusItem = () => ({
  text: '',
  tooltip: '' as string | undefined,
  name: '',
  command: '' as string | undefined,
  backgroundColor: undefined as ThemeColor | undefined,
  show: () => undefined,
  dispose: () => undefined,
})

export const window = {
  get activeTextEditor() {
    return state.activeFile
      ? { document: { uri: Uri.parse(`file://${state.activeFile}`) } }
      : undefined
  },
  createOutputChannel: () => ({
    append: () => undefined,
    appendLine: () => undefined,
    dispose: () => undefined,
  }),
  createTreeView: (id: string) => {
    calls.treeViews.push(id)
    return { onDidChangeVisibility: () => disposable, dispose: () => undefined }
  },
  createStatusBarItem: makeStatusItem,
  createWebviewPanel: (viewType: string, title: string, showOptions: unknown, options: unknown) => {
    calls.panels.push({ viewType, title, showOptions, options })
    return {
      webview: { html: '' },
      onDidDispose: () => disposable,
      reveal: () => undefined,
      dispose: () => undefined,
    }
  },
  showQuickPick: async (items: unknown[]): Promise<unknown> => {
    calls.quickPicks.push(items)
    return state.quickPickAnswer
  },
  showErrorMessage: async () => undefined,
  showWarningMessage: async () => undefined,
  showInformationMessage: async () => undefined,
  setStatusBarMessage: (message: string) => {
    calls.statusMessages.push(message)
    return disposable
  },
}
