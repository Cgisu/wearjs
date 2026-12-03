import * as fs from 'fs'
import * as path from 'path'
import * as vscode from 'vscode'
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
  runSimulatorCommand,
  runTargetCommand,
  runWatchCommand,
  syncCommand,
} from './cli'
import type { Platform, Subcommand, Target } from './cli'
import {
  ACTIVE_CONTEXT,
  COMMAND_IDS,
  SETTING_CLI_COMMAND,
  SETTING_SECTION,
  TARGET_STATE_KEY,
} from './commands'
import type { CommandId } from './commands'
import { loadDevices, reconcileTarget, statusText } from './devices'
import { WearDiagnostics } from './diagnostics'
import { runCapture, spawnServer, stopProcessTree } from './process'
import { PreviewManager } from './preview'
import { CONFIG_FILE, findProject } from './project'
import type { Project } from './project'
import { createWearTask } from './tasks'
import { DEVICES_VIEW_ID, DeviceTreeProvider, isDeviceNode } from './tree'

type Folder = vscode.WorkspaceFolder & { fsPath: string }
const asFolder = (folder: vscode.WorkspaceFolder): Folder => ({
  ...folder,
  fsPath: folder.uri.fsPath,
})

let preview: PreviewManager | undefined
let diagnostics: WearDiagnostics | undefined

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('wear.js')
  const provider = new DeviceTreeProvider()
  const treeView = vscode.window.createTreeView(DEVICES_VIEW_ID, { treeDataProvider: provider })
  const statusItem = vscode.window.createStatusBarItem(
    'wear.target',
    vscode.StatusBarAlignment.Left,
    50,
  )
  statusItem.name = 'wear.js target'
  statusItem.command = 'wear.selectTarget'

  let target: Target | undefined = context.workspaceState.get<Target>(TARGET_STATE_KEY)
  let devices: Target[] | undefined
  let devicesLoaded = false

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

  const refreshDevices = async (): Promise<void> => {
    const project = await resolveProject()
    if (!project) {
      provider.setState({ kind: 'error', message: `No ${CONFIG_FILE} found in the workspace.` })
      return
    }
    provider.setState({ kind: 'loading' })
    devicesLoaded = true
    const result = await loadDevices(
      runCapture(),
      buildInvocation(cliSetting(), devicesCommand()),
      project.dir,
    )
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

  preview = new PreviewManager({
    spawn: (cwd, invocation) => spawnServer(invocation, cwd),
    stop: stopProcessTree,
    createPanel: () =>
      vscode.window.createWebviewPanel(
        'wear.preview',
        'wear.js Preview',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        {
          // The page frames the dev server, which is all script. Webview content
          // runs in a sandboxed iframe whose `allow-scripts` flag is set only when
          // enableScripts is true, and nested frames inherit the sandbox, so with
          // false the framed page would not run. The page itself holds no script
          // and its policy (default-src 'none') forbids any.
          enableScripts: true,
          retainContextWhenHidden: true,
        },
      ),
    externalUri: async url =>
      (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(true),
    output,
  })

  diagnostics = new WearDiagnostics({
    run: runCapture(),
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

  const handlers: Record<CommandId, (argument?: unknown) => Promise<void> | void> = {
    'wear.sync': () => runWear(syncCommand()),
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
    'wear.addPlatform': async () => {
      const platform = await pickPlatform()
      if (platform) {
        await runWear(addCommand(platform))
      }
    },
    'wear.refreshDevices': () => refreshDevices(),
    'wear.selectTarget': async argument => {
      await selectTarget(argument)
    },
    'wear.openPreview': () => openPreview(),
    'wear.stopPreview': async () => {
      const project = await resolveProject()
      if (!project || !preview?.stop(project.dir)) {
        void vscode.window.showInformationMessage('wear.js: no preview is running.')
      }
    },
  }
  for (const id of COMMAND_IDS) {
    context.subscriptions.push(vscode.commands.registerCommand(id, handlers[id]))
  }

  context.subscriptions.push(
    output,
    treeView,
    statusItem,
    { dispose: () => preview?.stopAll() },
    { dispose: () => diagnostics?.dispose() },
    treeView.onDidChangeVisibility(event => {
      // The device query starts simulator tooling, so it waits until the view is shown.
      if (event.visible && !devicesLoaded) {
        void refreshDevices()
      }
    }),
  )

  renderTarget()
  statusItem.show()
  diagnostics.start()
  void resolveProject().then(project =>
    vscode.commands.executeCommand('setContext', ACTIVE_CONTEXT, project !== undefined),
  )
}

export function deactivate(): void {
  preview?.stopAll()
  preview = undefined
  diagnostics?.dispose()
  diagnostics = undefined
}
