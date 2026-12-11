import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import * as vscode from 'vscode'
import {
  capabilitySpecs,
  firstSentence,
  readCapabilities,
  setCapabilityEdits,
} from './capabilities'
import type { CapabilitySpec } from './capabilities'
import type { FixFile } from './findings'
import {
  DEFAULT_CLI_COMMAND,
  addCommand,
  buildCommand,
  buildInvocation,
  buildReleaseCommand,
  devicesCommand,
  doctorCommand,
  isPlatform,
  PLATFORMS,
  previewCommand,
  previewTargetCommand,
  runSimulatorCommand,
  runTargetCommand,
  runWatchCommand,
  syncCommand,
  versionCommand,
} from './cli'
import type { Invocation, Platform, Subcommand, Target } from './cli'
import {
  ACTIVE_CONTEXT,
  COMMAND_IDS,
  SETTING_CLI_COMMAND,
  SETTING_CODE_LENS,
  SETTING_SECTION,
  SETTING_WATCH_LOGS_REVEAL,
  SYNCED_CONFIG_STATE_KEY,
  TARGET_STATE_KEY,
  WATCH_CHANNEL_NAME,
} from './commands'
import type { CommandId } from './commands'
import { isAppSource, readAppDir } from './bundlecheck'
import { loadDevices, reconcileTarget, statusText } from './devices'
import type { Runner } from './devices'
import { WearDiagnostics } from './diagnostics'
import {
  ConfigFixProvider,
  findingKey,
  isFixArgument,
  isScreenArgument,
  LENS_LANGUAGES,
  ScreenLensProvider,
} from './providers'
import { changesCapabilities, fixOptions, planFix, quickFixes } from './quickfix'
import { parseParams } from './screens'
import {
  COMMAND_ROUTE,
  httpTransport,
  readRevealPolicy,
  routeUrl,
  shouldReveal,
  WatchLogClient,
} from './watchlogs'
import type { DevTools, LogSink, Transport } from './watchlogs'
import { GENERATED_LIST, listedFiles, parseVersion, platformState } from './platformstate'
import type { PlatformFacts, PlatformState } from './platformstate'
import { runCapture, spawnServer, stopProcessTree } from './process'
import {
  editorTarget,
  fileMessage,
  INSPECTOR_DIR,
  INSPECTOR_SCRIPT,
  INSPECTOR_STYLE,
  SESSION_FILE_FILTERS,
  SESSION_VIEW_TYPE,
  sessionPanelHtml,
  sessionPanelTitle,
} from './sessionfile'
import { createNonce } from './webview'
import { createSaveHandler } from './savesession'
import { PreviewManager } from './preview'
import type { ChildLike } from './preview'
import { CONFIG_FILE, findProject, nearestProject } from './project'
import type { Project } from './project'
import {
  isCapabilityNode,
  isPlatformNode,
  PROJECT_VIEW_ID,
  ProjectTreeProvider,
} from './projecttree'
import type { ProjectNode } from './projecttree'
import {
  appNameProblem,
  classifyProbe,
  CLI_PACKAGE,
  createAppCommand,
  detectPackageManager,
  installCliCommand,
  showsItems,
  STATE_CONTEXT,
  workspaceState,
} from './setup'
import type { CliProbe } from './setup'
import { isSyncTask, syncedPlatforms, syncStatus } from './syncstatus'
import {
  isReplayDebugSession,
  listRecordingItems,
  listRecordingsCommand,
  RECORDING_ROUTE,
  recordingBody,
  recordingDetail,
  replayCommand,
  scenarioCommand,
  ReplayDebugSession,
} from './recording'
import type { BreakAt } from './recording'
import { createShellTask, createWearTask } from './tasks'
import { DEVICES_VIEW_ID, DeviceTreeProvider, isDeviceNode } from './tree'

type Folder = vscode.WorkspaceFolder & { fsPath: string }
const asFolder = (folder: vscode.WorkspaceFolder): Folder => ({
  ...folder,
  fsPath: folder.uri.fsPath,
})

let preview: PreviewManager | undefined
let diagnostics: WearDiagnostics | undefined
/** The watch-log readers of the running previews, by project directory. */
const watchClients = new Map<string, WatchLogClient>()

/** How long the Preview lens waits for a preview it started to report its routes. */
const TOOLS_WAIT_MS = 60_000

/** What `activate` uses from outside the editor; tests replace the process runner and the HTTP transport. */
export interface ActivationDeps {
  run: Runner
  transport: Transport
  /** Starts the preview's dev server. */
  spawn: (cwd: string, invocation: Invocation) => ChildLike
}

const stopWatchClients = (): void => {
  for (const client of watchClients.values()) {
    client.stop()
  }
  watchClients.clear()
}

const hashText = (text: string): string => createHash('sha256').update(text).digest('hex')

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

const mtimeMs = (file: string): number | undefined => {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return undefined
  }
}

/** A new or empty directory, which is what create-wear accepts. */
const isUsableAppDir = (dir: string): boolean => {
  try {
    return fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length === 0
  } catch {
    return true
  }
}

/** What the files of `platforms/<name>` say, for `platformState`. */
const platformFacts = (projectDir: string, platform: Platform): PlatformFacts => {
  const platformDir = path.join(projectDir, 'platforms', platform)
  if (!fs.existsSync(platformDir)) {
    return { exists: false }
  }
  const listFile = path.join(platformDir, GENERATED_LIST)
  const generated = readJson(listFile)
  if (typeof generated !== 'object' || generated === null) {
    return { exists: true }
  }
  const times = [listFile, ...listedFiles(generated).map(file => path.join(platformDir, file))]
    .map(mtimeMs)
    .filter((time): time is number => time !== undefined)
  return {
    exists: true,
    generated,
    newestGeneratedMs: times.length > 0 ? Math.max(...times) : undefined,
  }
}

export function activate(
  context: vscode.ExtensionContext,
  deps: Partial<ActivationDeps> = {},
): void {
  const run = deps.run ?? runCapture()
  const transport = deps.transport ?? httpTransport
  const output = vscode.window.createOutputChannel('wear.js')
  // The watch logs get their own channel, made with its first line; it shows
  // itself at most once per editor session, as `wearjs.watchLogs.reveal` says.
  let watchChannel: vscode.OutputChannel | undefined
  let watchRevealed = false
  const watchSink: LogSink = {
    write(lines, kind) {
      watchChannel ??= vscode.window.createOutputChannel(WATCH_CHANNEL_NAME)
      for (const line of lines) {
        watchChannel.appendLine(line)
      }
      const policy = readRevealPolicy(
        vscode.workspace.getConfiguration(SETTING_SECTION).get(SETTING_WATCH_LOGS_REVEAL),
      )
      if (shouldReveal(policy, kind, watchRevealed)) {
        watchRevealed = true
        watchChannel.show(true)
      }
    },
  }
  const followWatch = (dir: string, tools: DevTools | undefined): void => {
    watchClients.get(dir)?.stop()
    watchClients.delete(dir)
    if (tools) {
      const client = new WatchLogClient(tools, transport, watchSink)
      watchClients.set(dir, client)
      client.start()
    }
  }
  const provider = new DeviceTreeProvider()
  const treeView = vscode.window.createTreeView(DEVICES_VIEW_ID, { treeDataProvider: provider })
  const projectTree = new ProjectTreeProvider()
  const projectView = vscode.window.createTreeView<ProjectNode>(PROJECT_VIEW_ID, {
    treeDataProvider: projectTree,
    manageCheckboxStateManually: true,
  })
  const statusItem = vscode.window.createStatusBarItem(
    'wear.target',
    vscode.StatusBarAlignment.Left,
    50,
  )
  statusItem.name = 'wear.js target'
  statusItem.command = 'wear.selectTarget'
  // Next to the target, on the left side: both describe the workspace.
  const syncItem = vscode.window.createStatusBarItem(
    'wear.sync',
    vscode.StatusBarAlignment.Left,
    49,
  )
  syncItem.name = 'wear.js sync'
  syncItem.command = 'wear.sync'

  let target: Target | undefined = context.workspaceState.get<Target>(TARGET_STATE_KEY)
  let devices: Target[] | undefined
  let devicesLoaded = false

  // What is known about the workspace: a project or not, whether the CLI
  // starts in it, and what the files of its platforms say.
  let hasProject: boolean | undefined
  let projectDir: string | undefined
  let probe: CliProbe = { state: 'unknown' }
  /** The first CLI check has ended (a timeout counts). */
  let probeDone = false
  let probeGeneration = 0
  let specs: CapabilitySpec[] | undefined
  let platformStates: PlatformState[] = []
  const runningSyncs = new Set<vscode.TaskExecution>()
  let lastSyncExit: number | undefined
  let syncAgain = false
  /** Create tasks by name, with the folder each one creates. */
  const creating = new Map<string, string>()

  const cliSetting = (): string =>
    vscode.workspace.getConfiguration(SETTING_SECTION).get<string>(SETTING_CLI_COMMAND) ||
    DEFAULT_CLI_COMMAND

  const renderTarget = (): void => {
    const status = statusText(target)
    statusItem.text = status.text
    statusItem.tooltip = status.tooltip
    // statusBarItem.warningBackground is one of the colors a status bar item may use
    // (StatusBarItem.backgroundColor in the VS Code API reference).
    statusItem.backgroundColor = status.warning
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined
    provider.setSelected(target)
  }
  const setTarget = async (next: Target | undefined): Promise<void> => {
    target = next
    await context.workspaceState.update(TARGET_STATE_KEY, next)
    renderTarget()
  }

  const resolveProject = async (): Promise<Project<Folder> | undefined> => {
    const folders = (vscode.workspace.workspaceFolders ?? []).map(asFolder)
    return findProject(
      folders,
      vscode.window.activeTextEditor?.document.uri.fsPath,
      dir => fs.existsSync(path.join(dir, CONFIG_FILE)),
      async () => {
        const [found] = await vscode.workspace.findFiles(
          `**/${CONFIG_FILE}`,
          '**/node_modules/**',
          1,
        )
        return found?.fsPath
      },
    )
  }
  const requireProject = async (): Promise<Project<Folder> | undefined> => {
    const project = await resolveProject()
    if (!project) {
      void vscode.window.showErrorMessage(`wear.js: no ${CONFIG_FILE} found in the workspace.`)
    }
    return project
  }

  const runWear = async (subcommand: Subcommand): Promise<void> => {
    const project = await requireProject()
    if (!project) {
      return
    }
    vscode.window.setStatusBarMessage(`wear.js: ${subcommand.label} in ${project.name}`, 5000)
    await vscode.tasks.executeTask(
      createWearTask(project.folder, project.dir, cliSetting(), subcommand),
    )
  }

  /** Record or Stop on the running `wear dev` of the project, as the page's buttons do. */
  const setRecording = async (action: 'start' | 'stop'): Promise<void> => {
    const project = await resolveProject()
    if (!project || !preview?.isRunning(project.dir)) {
      void vscode.window.showInformationMessage(
        'wear.js: no preview is running. Open Preview on Target starts a development session that can be recorded.',
      )
      return
    }
    const tools = preview.tools(project.dir)
    if (!tools) {
      void vscode.window.showInformationMessage(
        'wear.js: the preview has not printed its tools line yet, or @wearjs/cli in the project is older than the extension.',
      )
      return
    }
    try {
      await transport.postJson(routeUrl(tools, RECORDING_ROUTE), recordingBody(action))
      output.appendLine(`[wear.js] recording ${action === 'start' ? 'started' : 'stopped'}`)
      vscode.window.setStatusBarMessage(
        `wear.js: recording ${action === 'start' ? 'started' : 'stopped'}`,
        5000,
      )
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      output.appendLine(`[wear.js] recording ${action}: ${text}`)
      void vscode.window.showErrorMessage(
        `wear.js: could not ${action} the recording: ${text}. A recording needs a preview opened on a target.`,
      )
    }
  }

  /** A recording chosen from the project's recordings, newest first. */
  const pickRecording = async (
    dir: string,
    title = 'Recording to replay',
  ): Promise<string | undefined> => {
    const items = listRecordingItems(dir)
    if (items.length === 0) {
      void vscode.window.showInformationMessage(
        'wear.js: no recordings in .wear/recordings/. Record one with "Open Preview on Target" and "Start Recording".',
      )
      return undefined
    }
    const picked = await vscode.window.showQuickPick(
      items.map(item => ({ label: item.name, description: recordingDetail(item) })),
      { title, placeHolder: 'Newest first' },
    )
    return picked?.label
  }

  const replayRecording = async (): Promise<void> => {
    const project = await requireProject()
    if (!project) {
      return
    }
    const name = await pickRecording(project.dir)
    if (name !== undefined) {
      await runWear(replayCommand(name))
    }
  }

  const writeScenario = async (): Promise<void> => {
    const project = await requireProject()
    if (!project) {
      return
    }
    const name = await pickRecording(project.dir, 'Recording to write as a scenario')
    if (name !== undefined) {
      await runWear(scenarioCommand(name))
    }
  }

  const replayDebug = new ReplayDebugSession({
    spawn: deps.spawn ?? ((cwd, invocation) => spawnServer(invocation, cwd)),
    stop: stopProcessTree,
    startDebugging: configuration =>
      Promise.resolve(
        vscode.debug.startDebugging(
          undefined,
          configuration as unknown as vscode.DebugConfiguration,
        ),
      ),
    output,
  })
  const replayWithDebugger = async (): Promise<void> => {
    const project = await requireProject()
    if (!project) {
      return
    }
    if (replayDebug.running) {
      void vscode.window.showInformationMessage('wear.js: a replay under the debugger is running.')
      return
    }
    const name = await pickRecording(project.dir)
    if (name === undefined) {
      return
    }
    const where = await vscode.window.showQuickPick(
      [
        {
          label: 'error',
          description: 'Before the first entry the watch flagged error',
          breakAt: 'error' as BreakAt,
        },
        { label: 'start', description: 'Before the app script runs', breakAt: 'start' as BreakAt },
      ],
      { title: 'Stop the replay at' },
    )
    if (!where) {
      return
    }
    output.appendLine(`[wear.js] replay ${name} under the debugger, break ${where.breakAt}`)
    replayDebug.start(project.dir, cliSetting(), name, where.breakAt, problem => {
      if (problem !== undefined) {
        void vscode.window.showErrorMessage(`wear.js: the replay did not run: ${problem}`)
      }
    })
  }

  const refreshDevices = async (): Promise<void> => {
    const project = await resolveProject()
    // Wait for the first CLI check: a CLI that does not start gets the welcome
    // text, not the error of `wear devices`.
    const ready = (): boolean =>
      probeDone && project !== undefined && showsItems(workspaceState(true, probe))
    if (!project || !ready()) {
      // The view's welcome text says what is missing; the check's end loads again.
      provider.setState({ kind: 'none' })
      devicesLoaded = false
      return
    }
    provider.setState({ kind: 'loading' })
    devicesLoaded = true
    const result = await loadDevices(
      run,
      buildInvocation(cliSetting(), devicesCommand()),
      project.dir,
    )
    if (!ready()) {
      // The CLI check ended meanwhile and found no CLI.
      provider.setState({ kind: 'none' })
      devicesLoaded = false
      return
    }
    if (!result.ok) {
      devices = undefined
      output.appendLine(`[wear.js] ${result.message}`)
      provider.setState({ kind: 'error', message: result.message })
      return
    }
    devices = result.devices
    provider.setState({ kind: 'devices', devices })
    await setTarget(reconcileTarget(target, devices))
  }

  const pickPlatform = async (): Promise<Platform | undefined> => {
    const picked = await vscode.window.showQuickPick([...PLATFORMS], {
      placeHolder: 'Platform',
    })
    return picked !== undefined && isPlatform(picked) ? picked : undefined
  }

  const selectTarget = async (argument?: unknown): Promise<Target | undefined> => {
    if (isDeviceNode(argument)) {
      await setTarget(argument.device)
      return argument.device
    }
    if (!devices) {
      await refreshDevices()
    }
    if (!devices || devices.length === 0) {
      void vscode.window.showWarningMessage(
        devices
          ? 'wear.js: no watches, simulators or emulators found.'
          : 'wear.js: the device list is not available. See the Wear Devices view.',
      )
      return undefined
    }
    const picked = await vscode.window.showQuickPick(
      devices.map(device => ({
        label: `${device.platform} · ${device.name}`,
        description: `${device.kind} · ${device.state}`,
        device,
      })),
      { placeHolder: 'Select the target to run on' },
    )
    if (picked) {
      await setTarget(picked.device)
    }
    return picked?.device
  }

  const openPreview = async (): Promise<void> => {
    const project = await requireProject()
    if (!project || !preview) {
      return
    }
    const invocation = buildInvocation(cliSetting(), previewCommand())
    output.appendLine(`[wear.js] preview for ${project.name}`)
    preview.start(project.dir, project.name, invocation)
  }

  /**
   * Show a saved session file in the inspector, read-only, in a panel of its
   * own: the file given (from the Explorer), or one chosen in the open dialog.
   * A source frame opens its file when it is a file of the project.
   */
  const openSessionFile = async (argument?: unknown): Promise<void> => {
    let uri = argument instanceof vscode.Uri ? argument : undefined
    if (!uri) {
      const [chosen] =
        (await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: SESSION_FILE_FILTERS,
          openLabel: 'Open Session',
          title: 'Open a wear.js session file',
        })) ?? []
      uri = chosen
    }
    if (!uri) {
      return
    }
    let text: string
    try {
      text = await fs.promises.readFile(uri.fsPath, 'utf8')
    } catch (error) {
      void vscode.window.showErrorMessage(
        `wear.js: ${path.basename(uri.fsPath)} could not be read (${error instanceof Error ? error.message : String(error)}).`,
      )
      return
    }
    // The page checks the file with the inspector and reports its name, or
    // why it refused it: then the panel closes and the reason is shown.
    const inspector = vscode.Uri.file(context.asAbsolutePath(INSPECTOR_DIR))
    const panel = vscode.window.createWebviewPanel(
      SESSION_VIEW_TYPE,
      sessionPanelTitle(path.basename(uri.fsPath)),
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, localResourceRoots: [inspector] },
    )
    const webview = panel.webview
    const resource = (name: string): string =>
      webview
        .asWebviewUri(vscode.Uri.file(path.join(context.asAbsolutePath(INSPECTOR_DIR), name)))
        .toString()
    webview.html = sessionPanelHtml({
      text,
      scriptUri: resource(INSPECTOR_SCRIPT),
      styleUri: resource(INSPECTOR_STYLE),
      cspSource: webview.cspSource,
      nonce: createNonce(),
    })
    const opening = webview.onDidReceiveMessage(async message => {
      const report = fileMessage(message)
      if (report?.type === 'opened') {
        panel.title = sessionPanelTitle(report.name)
        return
      }
      if (report?.type === 'refused') {
        void vscode.window.showErrorMessage(`wear.js: ${report.message}`)
        panel.dispose()
        return
      }
      const project = await resolveProject()
      const place = project ? editorTarget(project.dir, message) : undefined
      if (!place) {
        if (typeof (message as { file?: unknown })?.file === 'string') {
          void vscode.window.showInformationMessage(
            `wear.js: ${String((message as { file: string }).file)} is not a file of the project.`,
          )
        }
        return
      }
      const at = new vscode.Position(place.line, place.column)
      try {
        await vscode.window.showTextDocument(vscode.Uri.file(place.file), {
          selection: new vscode.Range(at, at),
          viewColumn: vscode.ViewColumn.One,
        })
      } catch (error) {
        void vscode.window.showErrorMessage(
          `wear.js: ${path.basename(place.file)} could not be opened (${error instanceof Error ? error.message : String(error)}).`,
        )
      }
    })
    panel.onDidDispose(() => opening.dispose())
  }

  /** The preview with a development build on the selected target, as a device session. */
  const openPreviewOnTarget = async (): Promise<void> => {
    const project = await requireProject()
    if (!project || !preview) {
      return
    }
    const chosen = target ?? (await selectTarget())
    if (!chosen) {
      return
    }
    const invocation = buildInvocation(cliSetting(), previewTargetCommand(chosen))
    output.appendLine(`[wear.js] preview for ${project.name} on ${chosen.name}`)
    preview.start(project.dir, project.name, invocation, { restart: true })
  }

  const folderList = (): Folder[] => (vscode.workspace.workspaceFolders ?? []).map(asFolder)
  const hasConfig = (dir: string): boolean => fs.existsSync(path.join(dir, CONFIG_FILE))
  const readText = (file: string): string | undefined => {
    try {
      return fs.readFileSync(file, 'utf8')
    } catch {
      return undefined
    }
  }
  const isAppFile = (file: string): boolean => {
    const project = nearestProject(folderList(), file, hasConfig)
    return (
      project !== undefined &&
      isAppSource(file, project.dir, readAppDir(readText(path.join(project.dir, CONFIG_FILE))))
    )
  }

  /** Params typed for a screen, by file and screen, offered again the next time. */
  const lastParams = new Map<string, string>()
  const previewScreen = async (argument: unknown): Promise<void> => {
    if (!isScreenArgument(argument) || !preview) {
      return
    }
    const project = nearestProject(folderList(), argument.file, hasConfig)
    if (!project) {
      return
    }
    let params: Record<string, unknown> | undefined
    if (argument.needsParams) {
      const key = `${argument.file}\0${argument.screenId}`
      const input = await vscode.window.showInputBox({
        title: `Preview ${argument.screenId}`,
        prompt: 'Route params as a JSON object; leave empty to open the screen without params',
        placeHolder: '{"id": "run"}',
        value: lastParams.get(key) ?? '',
        validateInput: value => {
          const parsed = parseParams(value)
          return parsed.ok ? undefined : parsed.reason
        },
      })
      if (input === undefined) {
        return
      }
      const parsed = parseParams(input)
      if (!parsed.ok) {
        return
      }
      lastParams.set(key, input)
      params = parsed.params
    }
    if (!preview.isRunning(project.dir)) {
      output.appendLine(`[wear.js] preview for ${project.name}`)
    }
    preview.start(project.dir, project.name, buildInvocation(cliSetting(), previewCommand()))
    const tools = await preview.whenTools(project.dir, TOOLS_WAIT_MS)
    if (!tools) {
      const line = preview.isRunning(project.dir)
        ? 'the preview did not print its tools line; @wearjs/cli in the project may be older than the extension.'
        : 'the preview is not running.'
      output.appendLine(`[wear.js] Preview ${argument.screenId}: ${line}`)
      vscode.window.setStatusBarMessage(`wear.js: could not show ${argument.screenId}`, 5000)
      return
    }
    try {
      await transport.postJson(routeUrl(tools, COMMAND_ROUTE), {
        type: 'navigate',
        screenId: argument.screenId,
        ...(params === undefined ? {} : { params }),
      })
    } catch (error) {
      output.appendLine(
        `[wear.js] Preview ${argument.screenId}: ${error instanceof Error ? error.message : String(error)}`,
      )
      vscode.window.setStatusBarMessage(`wear.js: could not show ${argument.screenId}`, 5000)
    }
  }

  const saveSession = createSaveHandler<vscode.Uri>({
    chooseTarget: (folder, name) =>
      vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(folder, name)),
        filters: SESSION_FILE_FILTERS,
        saveLabel: 'Save Session',
        title: 'Save a wear.js session file',
      }),
    write: (uri, text) => vscode.workspace.fs.writeFile(uri, Buffer.from(text, 'utf8')),
    describe: uri => vscode.workspace.asRelativePath(uri, false),
  })

  preview = new PreviewManager({
    spawn: deps.spawn ?? ((cwd, invocation) => spawnServer(invocation, cwd)),
    stop: stopProcessTree,
    createPanel: dir => {
      const panel = vscode.window.createWebviewPanel(
        'wear.preview',
        'wear.js Preview',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        {
          // The page frames the dev server, which is all script. Webview content
          // runs in a sandboxed iframe whose `allow-scripts` flag is set only when
          // enableScripts is true, and nested frames inherit the sandbox, so with
          // false the framed page would not run. The page itself runs one script,
          // allowed by its nonce, that relays the editor's theme to the frame and
          // the frame's save requests to the extension.
          enableScripts: true,
          retainContextWhenHidden: true,
        },
      )
      // A session file the inspector in the frame saves: the editor's save dialog.
      const saving = panel.webview.onDidReceiveMessage(message =>
        saveSession(message, answer => void panel.webview.postMessage(answer), dir),
      )
      panel.onDidDispose(() => saving.dispose())
      return panel
    },
    externalUri: async url =>
      (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(true),
    output,
    // The watch logs follow the device sessions of the preview's server while it runs.
    onTools: followWatch,
  })

  diagnostics = new WearDiagnostics({
    run,
    cliSetting,
    log: line => output.appendLine(line),
    hasConfig: dir => fs.existsSync(path.join(dir, CONFIG_FILE)),
    readFile: file => {
      try {
        return fs.readFileSync(file, 'utf8')
      } catch {
        return undefined
      }
    },
  })

  const platformOf = async (): Promise<Platform | undefined> => target?.platform ?? pickPlatform()

  const capabilityList = (): CapabilitySpec[] => {
    // The CLI's schema, which the build copies next to the bundle.
    specs ??= capabilitySpecs(
      readJson(context.asAbsolutePath(path.join('dist', 'schemas', 'wear.config.schema.json'))),
    )
    return specs
  }
  /** By project directory and platform: the configuration hash the last successful sync saw. */
  type SyncedHashes = Record<string, Partial<Record<Platform, string>>>
  const syncedHashes = (): SyncedHashes =>
    context.workspaceState.get<SyncedHashes>(SYNCED_CONFIG_STATE_KEY) ?? {}
  const recordSync = async (dir: string, platforms: readonly Platform[]): Promise<void> => {
    let text: string
    try {
      text = fs.readFileSync(path.join(dir, CONFIG_FILE), 'utf8')
    } catch {
      return
    }
    const all = syncedHashes()
    const hash = hashText(text)
    const entry = { ...all[dir] }
    for (const platform of platforms) {
      entry[platform] = hash
    }
    await context.workspaceState.update(SYNCED_CONFIG_STATE_KEY, { ...all, [dir]: entry })
  }

  const renderSync = (): void => {
    const status = syncStatus({
      running: runningSyncs.size > 0,
      lastExitCode: lastSyncExit,
      platforms: hasProject ? platformStates : [],
    })
    syncItem.text = status.text
    syncItem.tooltip = status.tooltip
    if (status.visible) {
      syncItem.show()
    } else {
      syncItem.hide()
    }
  }

  /** Context keys, status items and view contents from what is known now. */
  const applyState = (): void => {
    const state = workspaceState(hasProject, probe)
    void vscode.commands.executeCommand('setContext', STATE_CONTEXT, state)
    if (hasProject) {
      statusItem.show()
    } else {
      statusItem.hide()
    }
    if (!showsItems(state)) {
      provider.setState({ kind: 'none' })
      projectTree.setModel(undefined)
    } else if (probeDone && treeView.visible && !devicesLoaded) {
      // Set before the query starts, so the calls that follow do not start another.
      devicesLoaded = true
      void refreshDevices()
    }
    renderSync()
  }

  /** Re-read the project; when it is another one than before, check the CLI in it again. */
  const refreshProject = async (reprobe = true): Promise<void> => {
    const project = await resolveProject()
    hasProject = project !== undefined
    if (!project) {
      projectDir = undefined
      platformStates = []
      applyState()
      return
    }
    if (reprobe && project.dir !== projectDir) {
      projectDir = project.dir
      void probeCli(project.dir)
    }
    projectDir = project.dir
    const configFile = path.join(project.dir, CONFIG_FILE)
    let text = ''
    try {
      text = fs.readFileSync(configFile, 'utf8')
    } catch {
      // Removed meanwhile; the watcher refreshes again.
    }
    const facts = {
      configMtimeMs: mtimeMs(configFile) ?? 0,
      configHash: hashText(text),
      cliVersion: probe.state === 'ok' ? probe.version : undefined,
    }
    const synced = syncedHashes()[project.dir] ?? {}
    const platforms = PLATFORMS.map(platform => ({
      platform,
      state: platformState(platformFacts(project.dir, platform), {
        ...facts,
        syncedConfigHash: synced[platform],
      }),
    }))
    platformStates = platforms.map(entry => entry.state)
    applyState()
    if (showsItems(workspaceState(true, probe))) {
      projectTree.setModel({ platforms, capabilities: readCapabilities(capabilityList(), text) })
    }
  }

  /** `wear --version` in the project: does the CLI command start? */
  const probeCli = async (dir: string): Promise<void> => {
    const generation = ++probeGeneration
    const result = await run(buildInvocation(cliSetting(), versionCommand()), dir)
    if (generation !== probeGeneration) {
      return
    }
    const next = classifyProbe(result, parseVersion)
    if (next.state === 'missing') {
      output.appendLine(
        `[wear.js] the wear command did not start in ${dir} (${result.error ?? `exit code ${String(result.code)}`}).`,
      )
    }
    if (probe.state === 'missing' && next.state !== 'missing') {
      devicesLoaded = false
    }
    probe = next
    probeDone = true
    await refreshProject(false)
  }

  const runSync = async (): Promise<void> => {
    if (runningSyncs.size > 0) {
      // One more run once the current one ends, so it sees the latest file.
      syncAgain = true
      return
    }
    await runWear(syncCommand())
  }

  const toggleCapability = async (argument?: unknown, checked?: unknown): Promise<void> => {
    const project = await requireProject()
    if (!project) {
      return
    }
    const uri = vscode.Uri.file(path.join(project.dir, CONFIG_FILE))
    const document = await vscode.workspace.openTextDocument(uri)
    const read = readCapabilities(capabilityList(), document.getText())
    if (!read.ok) {
      void vscode.window.showErrorMessage(`wear.js: ${read.reason}`)
      await refreshProject()
      return
    }
    let name: string
    let on: boolean
    if (isCapabilityNode(argument)) {
      name = argument.capability.name
      on = typeof checked === 'boolean' ? checked : !argument.capability.on
    } else {
      const picked = await vscode.window.showQuickPick(
        read.capabilities.map(capability => ({
          label: capability.name,
          description: capability.on ? 'on' : 'off',
          detail: firstSentence(capability.description),
          capability,
        })),
        { placeHolder: 'Capability to turn on or off' },
      )
      if (!picked) {
        return
      }
      name = picked.capability.name
      on = !picked.capability.on
    }
    const result = setCapabilityEdits(document.getText(), name, on)
    if (!result.ok) {
      void vscode.window.showErrorMessage(`wear.js: ${result.reason}`)
      await refreshProject()
      return
    }
    const wasDirty = document.isDirty
    const edit = new vscode.WorkspaceEdit()
    for (const change of result.edits) {
      edit.replace(
        uri,
        new vscode.Range(
          document.positionAt(change.offset),
          document.positionAt(change.offset + change.length),
        ),
        change.text,
      )
    }
    if (!(await vscode.workspace.applyEdit(edit))) {
      await refreshProject()
      return
    }
    if (wasDirty) {
      // Saving now would also save the edits that are not the toggle's.
      vscode.window.setStatusBarMessage(
        `wear.js: ${name} set to ${String(on)}. Save ${CONFIG_FILE} and run Sync.`,
        8000,
      )
      return
    }
    await document.save()
    await refreshProject()
    if (platformStates.some(state => state !== 'not-added')) {
      await runSync()
    }
  }

  /**
   * A quick fix: the edits of the finding, or of the alternative chosen, made
   * on the text of each file as it is now with the minimal JSON edit, then the
   * files saved, which runs `wear doctor` again. A file with other unsaved
   * changes is left unsaved, as a capability toggle leaves it. A fix that
   * changes a capability runs a sync, as the toggle does; one that changes
   * package.json says to install the dependencies.
   */
  const applyFix = async (argument: unknown): Promise<void> => {
    if (!isFixArgument(argument)) {
      return
    }
    const finding = diagnostics
      ?.findingsFor(argument.file)
      ?.find(item => item.id === argument.findingId && findingKey(item) === argument.path)
    const option = finding ? fixOptions(finding)[argument.index ?? 0] : undefined
    if (!finding || !option) {
      return
    }
    const fileOf = (file: FixFile | undefined): string =>
      file === undefined ? argument.file : path.join(path.dirname(argument.file), file)
    // wear.config.json places the fix; the other files are opened only when it changes them.
    const documents = new Map<FixFile | undefined, vscode.TextDocument>()
    for (const file of new Set([undefined, ...option.edits.map(edit => edit.file)])) {
      documents.set(file, await vscode.workspace.openTextDocument(vscode.Uri.file(fileOf(file))))
    }
    const textOf = (file: FixFile | undefined): string | undefined => documents.get(file)?.getText()
    const configText = textOf(undefined) ?? ''
    const fix = quickFixes([finding], configText, file => textOf(file)).find(
      candidate => candidate.index === (argument.index ?? 0),
    )
    const result = planFix(configText, option.edits, file => textOf(file))
    if (!result.ok) {
      void vscode.window.showErrorMessage(`wear.js: ${result.reason}`)
      return
    }
    if (result.changes.length === 0 || !fix) {
      return
    }
    const edit = new vscode.WorkspaceEdit()
    const changed: vscode.TextDocument[] = []
    for (const change of result.changes) {
      const document = documents.get(change.file)
      if (!document) {
        return
      }
      edit.replace(
        document.uri,
        new vscode.Range(
          document.positionAt(change.edit.offset),
          document.positionAt(change.edit.offset + change.edit.length),
        ),
        change.edit.text,
      )
      changed.push(document)
    }
    const dirty = changed.filter(document => document.isDirty)
    if (!(await vscode.workspace.applyEdit(edit))) {
      return
    }
    const otherFiles = result.changes.flatMap(change => (change.file ? [change.file] : []))
    if (otherFiles.length > 0) {
      void vscode.window.showInformationMessage(
        `wear.js: ${fix.title}. Install the dependencies with the project's package manager (npm install, pnpm install or yarn).`,
      )
    }
    if (dirty.length > 0) {
      vscode.window.setStatusBarMessage(
        `wear.js: ${fix.title}. Save ${dirty.map(document => path.basename(document.uri.fsPath)).join(' and ')} to check it again.`,
        8000,
      )
    }
    for (const document of changed) {
      if (!dirty.includes(document)) {
        await document.save()
      }
    }
    if (dirty.length > 0) {
      return
    }
    await refreshProject()
    if (changesCapabilities(fix) && platformStates.some(state => state !== 'not-added')) {
      await runSync()
    }
  }

  const createApp = async (): Promise<void> => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: 'Create App Here',
      title: 'Folder for the new app',
    })
    const parent = picked?.[0]?.fsPath
    if (!parent) {
      return
    }
    const name = await vscode.window.showInputBox({
      title: 'Create a wear.js app',
      prompt: `The app folder, created in ${parent}`,
      value: 'my-watch-app',
      validateInput: value =>
        appNameProblem(value, candidate => isUsableAppDir(path.join(parent, candidate))),
    })
    if (!name) {
      return
    }
    const label = `create ${name}`
    const line = createAppCommand(name)
    const folder = vscode.workspace.workspaceFolders?.[0]
    if (!folder) {
      // A task needs a workspace folder as its scope (the API reference says
      // global tasks are not supported), so a window without a folder runs the
      // command in a terminal. `appNameProblem` allows only letters, digits,
      // dots, dashes and underscores, which no shell interprets.
      const terminal = vscode.window.createTerminal({ name: `wear: ${label}`, cwd: parent })
      terminal.show()
      terminal.sendText([line.command, ...line.args].join(' '))
      return
    }
    creating.set(`wear: ${label}`, path.join(parent, name))
    await vscode.tasks.executeTask(createShellTask(folder, parent, label, line))
  }

  const installCli = async (): Promise<void> => {
    const project = await requireProject()
    if (!project) {
      return
    }
    const { manager } = detectPackageManager(project.dir, project.folder.fsPath, {
      exists: file => fs.existsSync(file),
      readPackageJson: dir => {
        const value = readJson(path.join(dir, 'package.json'))
        return typeof value === 'object' && value !== null && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : undefined
      },
    })
    const line = installCliCommand(manager, {
      pnpmWorkspaceRoot: fs.existsSync(path.join(project.dir, 'pnpm-workspace.yaml')),
    })
    await vscode.tasks.executeTask(
      createShellTask(project.folder, project.dir, `install ${CLI_PACKAGE}`, line),
    )
  }

  const taskEnded = async (event: vscode.TaskProcessEndEvent): Promise<void> => {
    const { task } = event.execution
    const synced = syncedPlatforms(task.definition)
    const cwd = (task.execution as vscode.ShellExecution | undefined)?.options?.cwd
    if (synced && event.exitCode === 0 && cwd) {
      // `wear run` and `wear build` sync their platform first.
      await recordSync(cwd, synced)
      if (!isSyncTask(task.definition)) {
        await refreshProject()
      }
    }
    if (isSyncTask(task.definition)) {
      runningSyncs.delete(event.execution)
      lastSyncExit = event.exitCode
      await refreshProject()
      if (syncAgain) {
        syncAgain = false
        await runSync()
      }
      return
    }
    if (task.definition.type !== 'wear' || event.exitCode !== 0) {
      creating.delete(task.name)
      return
    }
    if (task.definition.command === `install ${CLI_PACKAGE}` && projectDir) {
      await probeCli(projectDir)
      return
    }
    const created = creating.get(task.name)
    if (created) {
      creating.delete(task.name)
      const open = await vscode.window.showInformationMessage(
        `wear.js: created ${path.basename(created)}.`,
        'Open Folder',
      )
      if (open) {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(created))
      }
    }
  }

  const handlers: Record<
    CommandId,
    (argument?: unknown, ...rest: unknown[]) => Promise<void> | void
  > = {
    'wear.sync': () => runSync(),
    'wear.run': async () => {
      const chosen = target ?? (await selectTarget())
      if (chosen) {
        await runWear(runTargetCommand(chosen))
      }
    },
    'wear.runSimulator': async () => {
      const platform = await platformOf()
      if (platform) {
        await runWear(runSimulatorCommand(platform))
      }
    },
    'wear.runWatch': async () => {
      const platform = await platformOf()
      if (platform) {
        const name =
          target?.kind === 'physical' && target.platform === platform ? target.name : undefined
        await runWear(runWatchCommand(platform, name))
      }
    },
    'wear.build': async () => {
      const platform = await platformOf()
      if (platform) {
        await runWear(
          buildCommand(platform, target?.platform === platform && target.kind === 'physical'),
        )
      }
    },
    'wear.buildRelease': async () => {
      const platform = await pickPlatform()
      if (platform) {
        await runWear(buildReleaseCommand(platform))
      }
    },
    'wear.doctor': () => runWear(doctorCommand()),
    'wear.addPlatform': async argument => {
      const platform = isPlatformNode(argument) ? argument.platform : await pickPlatform()
      if (platform) {
        await runWear(addCommand(platform))
      }
    },
    'wear.refreshDevices': () => refreshDevices(),
    'wear.selectTarget': async argument => {
      await selectTarget(argument)
    },
    'wear.openPreview': () => openPreview(),
    'wear.openPreviewOnTarget': () => openPreviewOnTarget(),
    'wear.openSessionFile': argument => openSessionFile(argument),
    'wear.previewScreen': argument => previewScreen(argument),
    'wear.applyFix': argument => applyFix(argument),
    'wear.stopPreview': async () => {
      const project = await resolveProject()
      if (!project || !preview?.stop(project.dir)) {
        void vscode.window.showInformationMessage('wear.js: no preview is running.')
      }
    },
    'wear.startRecording': () => setRecording('start'),
    'wear.stopRecording': () => setRecording('stop'),
    'wear.listRecordings': () => runWear(listRecordingsCommand()),
    'wear.replayRecording': () => replayRecording(),
    'wear.replayWithDebugger': () => replayWithDebugger(),
    'wear.writeScenario': () => writeScenario(),
    'wear.createApp': () => createApp(),
    'wear.installCli': () => installCli(),
    'wear.toggleCapability': (argument, checked) => toggleCapability(argument, checked),
  }
  for (const id of COMMAND_IDS) {
    context.subscriptions.push(vscode.commands.registerCommand(id, handlers[id]))
  }

  const configWatcher = vscode.workspace.createFileSystemWatcher(`**/${CONFIG_FILE}`)
  const generatedWatcher = vscode.workspace.createFileSystemWatcher(
    `**/platforms/*/${GENERATED_LIST}`,
  )
  const packageWatcher = vscode.workspace.createFileSystemWatcher('**/package.json')
  const refresh = (): void => void refreshProject()
  const reprobe = (): void => {
    if (projectDir) {
      void probeCli(projectDir)
    }
  }
  const lenses = new ScreenLensProvider({
    enabled: () =>
      vscode.workspace.getConfiguration(SETTING_SECTION).get<boolean>(SETTING_CODE_LENS, true) !==
      false,
    isAppFile,
  })
  const fixes = new ConfigFixProvider(
    file => diagnostics?.findingsFor(file),
    (configFile, file) => {
      const other = path.join(path.dirname(configFile), file)
      return (
        vscode.workspace.textDocuments.find(document => document.uri.fsPath === other)?.getText() ??
        readText(other)
      )
    },
  )

  context.subscriptions.push(
    output,
    treeView,
    projectView,
    statusItem,
    syncItem,
    configWatcher,
    generatedWatcher,
    packageWatcher,
    configWatcher.onDidCreate(refresh),
    configWatcher.onDidChange(refresh),
    configWatcher.onDidDelete(refresh),
    generatedWatcher.onDidCreate(refresh),
    generatedWatcher.onDidChange(refresh),
    generatedWatcher.onDidDelete(refresh),
    packageWatcher.onDidChange(reprobe),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration(`${SETTING_SECTION}.${SETTING_CLI_COMMAND}`)) {
        reprobe()
      }
      if (event.affectsConfiguration(`${SETTING_SECTION}.${SETTING_CODE_LENS}`)) {
        lenses.refresh()
      }
    }),
    lenses,
    vscode.languages.registerCodeLensProvider(
      LENS_LANGUAGES.map(language => ({ scheme: 'file', language })),
      lenses,
    ),
    vscode.languages.registerCodeActionsProvider(
      { scheme: 'file', pattern: `**/${CONFIG_FILE}` },
      fixes,
      ConfigFixProvider.metadata,
    ),
    { dispose: () => watchChannel?.dispose() },
    { dispose: stopWatchClients },
    projectView.onDidChangeCheckboxState(async event => {
      for (const [node, state] of event.items) {
        if (isCapabilityNode(node)) {
          // Through the command, so the walkthrough sees the step done.
          await vscode.commands.executeCommand(
            'wear.toggleCapability',
            node,
            state === vscode.TreeItemCheckboxState.Checked,
          )
        }
      }
    }),
    vscode.tasks.onDidStartTaskProcess(event => {
      if (isSyncTask(event.execution.task.definition)) {
        runningSyncs.add(event.execution)
        lastSyncExit = undefined
        renderSync()
      }
    }),
    vscode.tasks.onDidEndTaskProcess(event => void taskEnded(event)),
    vscode.tasks.onDidEndTask(event => {
      // A task whose process never started ends without the event above.
      if (runningSyncs.delete(event.execution)) {
        renderSync()
      }
    }),
    { dispose: () => preview?.stopAll() },
    { dispose: () => replayDebug.stop() },
    vscode.debug.onDidTerminateDebugSession(session => {
      // The replay waits for the debugger to disconnect; ending the session ends it.
      if (isReplayDebugSession(session)) {
        replayDebug.stop()
      }
    }),
    { dispose: () => diagnostics?.dispose() },
    treeView.onDidChangeVisibility(event => {
      // The device query starts simulator tooling, so it waits until the view is shown.
      if (event.visible && !devicesLoaded) {
        void refreshDevices()
      }
    }),
  )

  // The views are shown once the extension is active; their content or
  // welcome text follows `wear.state`.
  void vscode.commands.executeCommand('setContext', ACTIVE_CONTEXT, true)
  renderTarget()
  applyState()
  diagnostics.start()
  void refreshProject()
}

export function deactivate(): void {
  preview?.stopAll()
  preview = undefined
  stopWatchClients()
  diagnostics?.dispose()
  diagnostics = undefined
}
