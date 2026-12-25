import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vscode from 'vscode'
import { activate, deactivate } from './extension'
import { COMMAND_IDS } from './commands'
import { buildExtension } from './build/build'
import { createShellTask, createWearTask, toShellArg } from './tasks'
import type { Runner } from './devices'
import { PROJECT_CONTEXT } from './projecttree'
import { STATE_CONTEXT } from './setup'
import type { WorkspaceState } from './setup'
import * as stub from '../test/vscode'

const packageDir = path.resolve(__dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const sibling = (...parts: string[]): string => path.resolve(packageDir, '..', ...parts)

const SCHEMA = sibling('cli', 'schema', 'wear.config.schema.json')

const fakeContext = () => {
  const memento = new Map<string, unknown>()
  return {
    subscriptions: [] as { dispose(): unknown }[],
    workspaceState: {
      get: <T>(key: string): T | undefined => memento.get(key) as T | undefined,
      update: async (key: string, value: unknown) => void memento.set(key, value),
    },
    // The schema the build copies into dist, read from the CLI so no build is needed.
    asAbsolutePath: (relative: string): string =>
      relative === path.join('dist', 'schemas', 'wear.config.schema.json')
        ? SCHEMA
        : path.join(packageDir, relative),
  }
}

/** The arguments of each command line the fake runner was given. */
const runs: string[][] = []

/** A runner in place of child processes: `wear --version` answers as `cli` says. */
const fakeRun =
  (cli: 'ok' | 'missing' = 'ok'): Runner =>
  async invocation => {
    const args = invocation.args.map(arg => arg.value)
    runs.push(args)
    if (args.includes('--version')) {
      return cli === 'ok'
        ? { code: 0, stdout: '0.1.0-alpha.1\n', stderr: '' }
        : { code: 1, stdout: '', stderr: 'npm error could not determine executable to run\n' }
    }
    return { code: 1, stdout: '', stderr: 'not in this test' }
  }

const activateWith = (cli: 'ok' | 'missing' = 'ok') => {
  const context = fakeContext()
  activate(context as unknown as vscode.ExtensionContext, { run: fakeRun(cli) })
  return context
}

/** Let the promises that activation and the handlers started run to the end. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

const contextValue = (key: string): unknown =>
  [...stub.calls.contexts].reverse().find(([name]) => name === key)?.[1]

describe('manifest', () => {
  const contributed: string[] = manifest.contributes.commands.map(
    (c: { command: string }) => c.command,
  )

  it('contributes exactly the commands the code lists', () => {
    expect([...contributed].sort()).toEqual([...COMMAND_IDS].sort())
    for (const command of manifest.contributes.commands) {
      expect(command.category).toBe('wear.js')
    }
  })

  it('registers exactly the contributed commands on activation', () => {
    stub.reset()
    activateWith()
    expect([...stub.calls.commands].sort()).toEqual([...contributed].sort())
    expect(stub.calls.treeViews).toEqual(['wear.devices', 'wear.project'])
    expect(stub.calls.collections.map(collection => collection.name)).toEqual(['wear'])
    expect(manifest.contributes.views.explorer.map((view: { id: string }) => view.id)).toEqual([
      'wear.devices',
      'wear.project',
    ])
    deactivate()
    expect(stub.calls.collections[0].disposed).toBe(true)
  })

  it('shows the views in the Explorer once active, each with an icon', () => {
    for (const view of manifest.contributes.views.explorer) {
      expect(view.when).toBe('wear.active')
      expect(view.icon).toMatch(/^\$\([a-z-]+\)$/)
    }
    expect(manifest.contributes.viewsContainers).toBeUndefined()
  })

  it('declares where it runs: not in virtual workspaces, on the workspace side', () => {
    expect(manifest.capabilities.virtualWorkspaces).toEqual({
      supported: false,
      description: expect.stringMatching(/\S/),
    })
    expect(manifest.extensionKind).toEqual(['workspace'])
  })

  it('has welcome text for no project and no CLI in both views, with links in sentences', () => {
    const welcome: { view: string; contents: string; when: string }[] =
      manifest.contributes.viewsWelcome
    const states: WorkspaceState[] = ['noProject', 'noCli']
    for (const view of ['wear.devices', 'wear.project']) {
      expect(
        welcome
          .filter(entry => entry.view === view)
          .map(entry => entry.when)
          .sort(),
      ).toEqual(states.map(state => `${STATE_CONTEXT} == ${state}`).sort())
    }
    for (const entry of welcome) {
      // A link alone on its line is drawn as a button; the guidelines prefer links.
      for (const line of entry.contents.split('\n')) {
        expect(line.trim()).not.toMatch(/^\[[^\]]*\]\([^)]*\)$/)
      }
      for (const [, id] of entry.contents.matchAll(/\(command:([\w.]+)/g)) {
        expect(id === 'workbench.action.openSettings' || contributed.includes(id)).toBe(true)
      }
    }
    expect(welcome.find(e => e.when.endsWith('noProject'))?.contents).toContain(
      '(command:wear.createApp)',
    )
    expect(welcome.find(e => e.when.endsWith('noCli'))?.contents).toContain(
      '(command:wear.installCli)',
    )
  })

  it('has one walkthrough of five verb-led steps with theme-coloured images', () => {
    const [walkthrough, ...others] = manifest.contributes.walkthroughs
    expect(others).toEqual([])
    const steps: {
      title: string
      description: string
      media: { svg: string; altText: string }
      completionEvents?: string[]
    }[] = walkthrough.steps
    expect(steps.map(step => step.title)).toEqual([
      'Create an app',
      'Open the preview',
      'Inspect a screen',
      'Run on a watch',
      'Turn on a capability',
    ])
    for (const step of steps) {
      // The action: one command link whose text starts with a verb.
      const [link, ...more] = [...step.description.matchAll(/\[([^\]]+)\]\(command:([\w.]+)\)/g)]
      expect(more).toEqual([])
      expect(link[1]).toMatch(/^(Create|Open|Run|Turn) /)
      expect(contributed).toContain(link[2])
      expect(step.media.altText).toMatch(/\S/)
      // Walkthrough text marks code with double backticks; a single one prints as is.
      expect(step.description.replace(/``[^`]+``/g, '')).not.toContain('`')
      const svg = fs.readFileSync(path.join(packageDir, step.media.svg), 'utf8')
      expect(svg).toMatch(/^<svg /)
      expect(svg).toContain('var(--vscode-foreground)')
      // Colours come from the theme only.
      expect(svg).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|fill="(?!none)/)
      for (const event of step.completionEvents ?? []) {
        const [kind, value] = event.split(/:(.*)/)
        expect(['onCommand', 'onContext']).toContain(kind)
        if (kind === 'onCommand') {
          expect(contributed).toContain(value)
        }
      }
    }
  })

  it('offers project commands in the palette only in a project, and three item actions at most', () => {
    const palette: { command: string; when: string }[] = manifest.contributes.menus.commandPalette
    for (const id of ['wear.installCli', 'wear.toggleCapability']) {
      expect(palette.find(entry => entry.command === id)?.when).toMatch(/wear\.state == /)
    }
    expect(palette.find(entry => entry.command === 'wear.createApp')).toBeUndefined()
    const inline: { command: string; when: string; group: string }[] = manifest.contributes.menus[
      'view/item/context'
    ].filter((entry: { group: string }) => entry.group === 'inline')
    const perItem = new Map<string, number>()
    for (const entry of inline) {
      perItem.set(entry.when, (perItem.get(entry.when) ?? 0) + 1)
      const command = manifest.contributes.commands.find(
        (c: { command: string }) => c.command === entry.command,
      )
      expect(command.icon).toMatch(/^\$\(/)
    }
    expect(Math.max(...perItem.values())).toBeLessThanOrEqual(3)
    const contexts = Object.values(PROJECT_CONTEXT)
    for (const entry of manifest.contributes.menus['view/item/context']) {
      const item = /viewItem == (\w+)/.exec(entry.when)?.[1]
      expect(item === 'wearDevice' || contexts.includes(item as never)).toBe(true)
    }
  })

  it('ships the walkthrough images in the package', () => {
    const ignore = fs.readFileSync(path.join(packageDir, '.vscodeignore'), 'utf8')
    expect(ignore).not.toMatch(/^media/m)
  })

  it('activates when the workspace holds a wear.config.json', () => {
    expect(manifest.activationEvents).toEqual(['workspaceContains:**/wear.config.json'])
  })

  it('declares the CLI setting with its default', () => {
    const setting = manifest.contributes.configuration.properties['wearjs.cliCommand']
    expect(setting.type).toBe('string')
    expect(setting.default).toBe('npx --no -- wear')
  })

  it('declares every setting with a default and a description', () => {
    const properties: Record<string, Record<string, unknown>> = manifest.contributes.configuration
      .properties
    for (const setting of Object.values(properties)) {
      expect(setting.default).toBeDefined()
      expect(String(setting.markdownDescription ?? setting.description)).toMatch(/\S/)
    }
    expect(properties['wearjs.codeLens.enabled']).toMatchObject({ type: 'boolean', default: true })
    expect(properties['wearjs.watchLogs.reveal']).toMatchObject({
      type: 'string',
      enum: ['never', 'onError', 'always'],
      default: 'onError',
    })
    expect(properties['wearjs.watchLogs.reveal'].enumDescriptions).toHaveLength(3)
  })

  it('keeps the commands of the lens and the quick fixes out of the palette', () => {
    const palette: { command: string; when: string }[] = manifest.contributes.menus.commandPalette
    for (const id of ['wear.previewScreen', 'wear.applyFix']) {
      expect(palette.find(entry => entry.command === id)?.when).toBe('false')
    }
    expect(palette.find(entry => entry.command === 'wear.openPreviewOnTarget')?.when).toBe(
      'wear.state == ready',
    )
  })

  it('registers the lens and the quick fixes on activation', () => {
    stub.reset()
    activateWith()
    expect(stub.calls.lensProviders).toHaveLength(1)
    expect(stub.calls.actionProviders.map(entry => entry.metadata)).toEqual([
      { providedCodeActionKinds: [stub.CodeActionKind.QuickFix] },
    ])
    // The watch output is made with its first line, not on activation.
    expect(stub.calls.channels.map(channel => channel.name)).toEqual(['wear.js'])
    deactivate()
  })

  it('declares the identity the packaging tool needs', () => {
    expect(manifest.name).toBe('wearjs-vscode')
    expect(manifest.displayName).toBe('wear.js')
    expect(manifest.publisher).toMatch(/^[a-z0-9][a-z0-9-]*$/)
    expect(manifest.private).toBe(true)
    expect(manifest.license).toBe('MIT')
    expect(manifest.version).toBe(
      JSON.parse(fs.readFileSync(sibling('wearx', 'package.json'), 'utf8')).version,
    )
    expect(manifest.engines.vscode).toBe('^1.93.0')
    expect(manifest.devDependencies['@types/vscode']).toMatch(/^~1\.93\./)
    expect(fs.existsSync(path.join(packageDir, 'LICENSE'))).toBe(true)
    expect(fs.existsSync(path.join(packageDir, 'README.md'))).toBe(true)
  })

  it('does not run the CLI from an untrusted workspace', () => {
    expect(manifest.capabilities.untrustedWorkspaces.supported).toBe(false)
  })

  it('refers to files that a build writes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-vscode-'))
    try {
      // Stand-ins for the inspector's built script and stylesheet.
      const inspectorScript = path.join(root, 'devtools.js')
      const inspectorStyle = path.join(root, 'devtools.css')
      fs.writeFileSync(inspectorScript, 'var WearDevtools = {}\n')
      fs.writeFileSync(inspectorStyle, '.wd-root {}\n')
      const result = await buildExtension({
        packageDir,
        outDir: path.join(root, 'dist'),
        schemaPath: sibling('cli', 'schema', 'wear.config.schema.json'),
        buildersPath: sibling('ui', 'src', 'builders.ts'),
        inspectorScript,
        inspectorStyle,
      })
      expect(result.files).toEqual([
        'THIRD_PARTY_NOTICES.txt',
        'extension.js',
        'icon.png',
        'inspector/devtools.css',
        'inspector/devtools.js',
        'schemas/wear.config.schema.json',
        'snippets/wear.json',
      ])
      expect(fs.readFileSync(path.join(root, 'dist', 'inspector', 'devtools.js'), 'utf8')).toBe(
        'var WearDevtools = {}\n',
      )
      expect(fs.readFileSync(path.join(root, 'dist', 'THIRD_PARTY_NOTICES.txt'), 'utf8')).toBe(
        fs.readFileSync(sibling('devtools', 'THIRD_PARTY_NOTICES.txt'), 'utf8'),
      )
      const referenced = [
        manifest.main,
        manifest.icon,
        ...manifest.contributes.jsonValidation.map((entry: { url: string }) => entry.url),
        ...manifest.contributes.snippets.map((entry: { path: string }) => entry.path),
      ]
      for (const file of referenced) {
        expect(fs.existsSync(path.join(root, file))).toBe(true)
      }
      // The icon is a PNG of 128x128 pixels.
      const icon = fs.readFileSync(path.join(root, 'dist', 'icon.png'))
      expect(icon.subarray(1, 4).toString()).toBe('PNG')
      expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([128, 128])
      // The bundle leaves `vscode` to the editor.
      const bundle = fs.readFileSync(path.join(root, 'dist', 'extension.js'), 'utf8')
      expect(bundle).toContain('require("vscode")')
      // No TypeScript compiler: the language ids of the Preview lens name it, nothing else may.
      expect(bundle).not.toMatch(/require\("typescript"\)|createSourceFile|ScriptTarget/)
      const snippets = JSON.parse(
        fs.readFileSync(path.join(root, 'dist', 'snippets', 'wear.json'), 'utf8'),
      )
      expect(Object.keys(snippets)).toContain('wear.js WMetric')
      expect(
        JSON.parse(
          fs.readFileSync(path.join(root, 'dist', 'schemas', 'wear.config.schema.json'), 'utf8'),
        ),
      ).toEqual(
        JSON.parse(fs.readFileSync(sibling('cli', 'schema', 'wear.config.schema.json'), 'utf8')),
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  }, 30000)

  it('opens no debugging port of the editor and speaks no DevTools protocol', () => {
    // Only the editor check's launcher gives its own editor such a port; the
    // shipped sources reach the framed page through postMessage alone.
    const sources = fs
      .readdirSync(path.join(packageDir, 'src'), { recursive: true, encoding: 'utf8' })
      .filter(name => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
    expect(sources.length).toBeGreaterThan(10)
    const found = sources.filter(name =>
      /remote-debugging|remoteDebugging|webSocketDebuggerUrl|Target\.attachToTarget|Runtime\.evaluate|Page\.enable/.test(
        fs.readFileSync(path.join(packageDir, 'src', name), 'utf8'),
      ),
    )
    expect(found).toEqual([])
  })
})

describe('tasks', () => {
  const folder = {
    uri: stub.Uri.parse('file:///ws'),
    name: 'ws',
    index: 0,
  } as unknown as vscode.WorkspaceFolder

  it('runs the command in the project with each argument separate and data quoted', () => {
    const task = createWearTask(folder, '/ws/app', 'npx wear', {
      label: 'run watchos',
      args: [
        { value: 'run', strong: false },
        { value: 'watchos', strong: false },
        { value: `--device=It's "mine" $(x)`, strong: true },
      ],
    })
    const execution = task.execution as unknown as stub.ShellExecution
    expect(task.name).toBe('wear: run watchos')
    expect(task.definition).toEqual({ type: 'wear', command: 'run watchos' })
    expect(execution.options).toEqual({ cwd: '/ws/app' })
    expect(execution.command).toEqual({ value: 'npx', quoting: stub.ShellQuoting.Strong })
    expect(execution.args).toEqual([
      { value: 'wear', quoting: stub.ShellQuoting.Strong },
      'run',
      'watchos',
      { value: `--device=It's "mine" $(x)`, quoting: stub.ShellQuoting.Strong },
    ])
    expect(manifest.contributes.taskDefinitions[0].type).toBe(task.definition.type)
  })

  it('maps plain arguments to plain strings', () => {
    expect(toShellArg({ value: 'sync', strong: false })).toBe('sync')
  })
})

describe('shell tasks', () => {
  it('runs a program in a folder, quoting anything that is not a plain word', () => {
    const task = createShellTask(stub.TaskScope.Global as never, '/ws', 'create my app', {
      command: 'npm',
      args: ['create', 'wear@next', 'my app'],
    })
    const execution = task.execution as unknown as stub.ShellExecution
    expect(task.name).toBe('wear: create my app')
    expect(task.definition).toEqual({ type: 'wear', command: 'create my app' })
    expect(execution.command).toBe('npm')
    expect(execution.args).toEqual([
      'create',
      'wear@next',
      { value: 'my app', quoting: stub.ShellQuoting.Strong },
    ])
    expect(execution.options).toEqual({ cwd: '/ws' })
  })
})

describe('commands', () => {
  const setup = async (cli: 'ok' | 'missing' = 'ok') => {
    stub.reset()
    stub.state.workspaceFolders = [{ uri: stub.Uri.parse('file:///ws/app'), name: 'app', index: 0 }]
    stub.state.findFiles = [stub.Uri.parse('file:///ws/app/wear.config.json')]
    activateWith(cli)
    await settle()
    return stub.handlers
  }

  it('runs sync as a task in the project and names the project', async () => {
    const handlers = await setup()
    await handlers.get('wear.sync')?.()
    const [task] = stub.calls.tasks
    expect(task.name).toBe('wear: sync')
    expect((task.execution.options as { cwd: string }).cwd).toBe('/ws/app')
    expect(stub.calls.statusMessages).toContain('wear.js: sync in app')
    deactivate()
  })

  it('asks for the platform of an add and runs nothing when it is dismissed', async () => {
    const handlers = await setup()
    await handlers.get('wear.addPlatform')?.()
    expect(stub.calls.quickPicks).toEqual([['watchos', 'wearos']])
    expect(stub.calls.tasks).toHaveLength(0)
    stub.state.quickPickAnswer = 'wearos'
    await handlers.get('wear.addPlatform')?.()
    expect(stub.calls.tasks[0].name).toBe('wear: add wearos')
    deactivate()
  })

  it('opens the preview beside the editor with the policy-compatible options', async () => {
    const handlers = await setup()
    await handlers.get('wear.openPreview')?.()
    expect(stub.calls.panels).toHaveLength(1)
    expect(stub.calls.panels[0]).toMatchObject({
      viewType: 'wear.preview',
      title: 'wear.js Preview',
      showOptions: { viewColumn: vscode.ViewColumn.Beside },
    })
    deactivate()
  })

  describe('session files', () => {
    const SESSION = {
      format: 'wearjs-session',
      version: 1,
      name: 'Run crash',
      savedAt: '2026-12-05T10:15:30.000Z',
      appData: 'removed',
      events: [{ type: 'log', level: 'info', message: 'hello', at: 1 }],
      frames: [],
    }
    const writeTemp = (name: string, text: string): string => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-session-'))
      const file = path.join(dir, name)
      fs.writeFileSync(file, text)
      return file
    }

    it('opens a chosen session file in an inspector panel of its own', async () => {
      const handlers = await setup()
      const file = writeTemp('run.wear-session.json', JSON.stringify(SESSION))
      stub.state.openDialogAnswer = [stub.Uri.file(file)]
      await handlers.get('wear.openSessionFile')?.()
      expect(stub.calls.panels).toHaveLength(1)
      const [panel] = stub.calls.panels
      expect(panel).toMatchObject({
        viewType: 'wear.session',
        title: 'wear.js Session: run.wear-session.json',
        options: { enableScripts: true },
      })
      // The page carries the file's text and checks it with the inspector.
      expect(panel.webview.html).toContain('Run crash')
      expect(panel.webview.html).toContain('vscode-webview://fake')
      expect(panel.webview.html).toMatch(/dist\/inspector\/devtools\.js/)
      // It reports the session's name, which becomes the title.
      await panel.webview.post({ type: 'opened', name: 'Run crash' })
      expect(panel.panel.title).toBe('wear.js Session: Run crash')
      deactivate()
    })

    it('opens the file given from the Explorer without asking', async () => {
      const handlers = await setup()
      const file = writeTemp('given.json', JSON.stringify(SESSION))
      await handlers.get('wear.openSessionFile')?.(stub.Uri.file(file))
      expect(stub.calls.panels).toHaveLength(1)
      deactivate()
    })

    it('closes the panel of a refused file and shows the reason, and reads nothing when cancelled', async () => {
      const handlers = await setup()
      stub.state.openDialogAnswer = [
        stub.Uri.file(writeTemp('new.json', JSON.stringify({ ...SESSION, version: 2 }))),
      ]
      await handlers.get('wear.openSessionFile')?.()
      const reason =
        'This session file has version 2; these tools open version 1. Open it with the wear.js tools that saved it.'
      await stub.calls.panels[0].webview.post({ type: 'refused', message: reason })
      expect(stub.calls.panels[0].panel.disposed).toBe(true)
      stub.state.openDialogAnswer = [stub.Uri.file(path.join(os.tmpdir(), 'wear-missing.json'))]
      await handlers.get('wear.openSessionFile')?.()
      stub.state.openDialogAnswer = undefined
      await handlers.get('wear.openSessionFile')?.()
      expect(stub.calls.panels).toHaveLength(1)
      expect(stub.calls.errors[0]).toBe(`wear.js: ${reason}`)
      expect(stub.calls.errors[1]).toMatch(/^wear\.js: wear-missing\.json could not be read \(/)
      expect(stub.calls.errors).toHaveLength(2)
      deactivate()
    })

    it('opens a project file of a frame at its position, and nothing outside the project', async () => {
      const handlers = await setup()
      stub.state.openDialogAnswer = [stub.Uri.file(writeTemp('a.json', JSON.stringify(SESSION)))]
      await handlers.get('wear.openSessionFile')?.()
      const { webview } = stub.calls.panels[0]
      await webview.post({ type: 'open', file: 'app/app.js', line: 12, column: 5 })
      expect(stub.calls.shownDocuments).toHaveLength(1)
      const shown = stub.calls.shownDocuments[0]
      expect(shown.uri.fsPath).toBe(path.join(path.resolve('/ws/app'), 'app', 'app.js'))
      const selection = (shown.options as { selection: vscode.Range }).selection
      expect([selection.start.line, selection.start.character]).toEqual([11, 4])
      await webview.post({ type: 'open', file: '../outside.js', line: 1 })
      expect(stub.calls.shownDocuments).toHaveLength(1)
      expect(stub.calls.information).toContain(
        'wear.js: ../outside.js is not a file of the project.',
      )
      deactivate()
    })
  })

  it('adds the platform of a node in the Wear Project view without asking', async () => {
    const handlers = await setup()
    await handlers.get('wear.addPlatform')?.({
      kind: 'platform',
      platform: 'watchos',
      state: 'not-added',
    })
    expect(stub.calls.quickPicks).toHaveLength(0)
    expect(stub.calls.tasks[0].name).toBe('wear: add watchos')
    deactivate()
  })

  it('sets the context keys the views and their welcome text follow', async () => {
    await setup('ok')
    expect(contextValue('wear.active')).toBe(true)
    expect(contextValue(STATE_CONTEXT)).toBe('ready')
    deactivate()
    await setup('missing')
    expect(contextValue(STATE_CONTEXT)).toBe('noCli')
    deactivate()
    stub.reset()
    stub.state.workspaceFolders = [{ uri: stub.Uri.parse('file:///ws/other'), name: 'o', index: 0 }]
    activateWith()
    await settle()
    expect(contextValue('wear.active')).toBe(true)
    expect(contextValue(STATE_CONTEXT)).toBe('noProject')
    // No project: neither status item is shown.
    expect(stub.calls.statusItems.map(item => item.visible)).toEqual([false, false])
    deactivate()
  })

  it('waits for the CLI check before listing devices, and shows the welcome text when it fails', async () => {
    stub.reset()
    runs.length = 0
    stub.state.treeVisible = true
    stub.state.workspaceFolders = [{ uri: stub.Uri.parse('file:///ws/app'), name: 'app', index: 0 }]
    stub.state.findFiles = [stub.Uri.parse('file:///ws/app/wear.config.json')]
    activateWith('missing')
    await settle()
    const devicesProvider = stub.calls.devicesProviders[0] as { getChildren(): unknown[] }
    expect(devicesProvider.getChildren()).toEqual([])
    expect(runs.filter(args => args.includes('devices'))).toEqual([])
    expect(contextValue(STATE_CONTEXT)).toBe('noCli')
    deactivate()

    stub.reset()
    runs.length = 0
    stub.state.treeVisible = true
    stub.state.workspaceFolders = [{ uri: stub.Uri.parse('file:///ws/app'), name: 'app', index: 0 }]
    stub.state.findFiles = [stub.Uri.parse('file:///ws/app/wear.config.json')]
    activateWith('ok')
    await settle()
    // The check first, then one device query.
    expect(runs.map(args => args.find(arg => arg === '--version' || arg === 'devices'))).toEqual([
      '--version',
      'devices',
    ])
    deactivate()
  })

  it('turns a capability on with an edit of wear.config.json and saves it', async () => {
    const handlers = await setup()
    const document = new stub.EditableDocument(
      stub.Uri.file('/ws/app/wear.config.json'),
      '{\n  "appId": "com.example.a",\n  // the run screen\n  "capabilities": {\n    "haptics": true\n  }\n}\n',
    )
    stub.state.documents.set('/ws/app/wear.config.json', document)
    // From the view's checkbox, through the command.
    for (const listener of stub.listeners.checkbox) {
      await listener({
        items: [
          [
            {
              kind: 'capability',
              capability: {
                name: 'health',
                description: '',
                default: false,
                on: false,
                explicit: false,
                invalid: false,
              },
            },
            stub.TreeItemCheckboxState.Checked,
          ],
        ],
      })
    }
    expect(stub.calls.executed.map(call => call.id)).toContain('wear.toggleCapability')
    expect(document.text).toBe(
      '{\n  "appId": "com.example.a",\n  // the run screen\n  "capabilities": {\n    "haptics": true,\n    "health": true\n  }\n}\n',
    )
    expect(document.saved).toBe(1)
    // No platform is added (no platforms directory), so nothing is synced.
    expect(stub.calls.tasks).toHaveLength(0)

    // From the palette: a quick pick of the capabilities; picking one flips it.
    stub.state.quickPickAnswer = undefined
    await handlers.get('wear.toggleCapability')?.()
    const [picks] = stub.calls.quickPicks as { label: string; description: string }[][]
    expect(picks.find(pick => pick.label === 'health')?.description).toBe('on')
    expect(picks.find(pick => pick.label === 'storage')?.description).toBe('on')
    deactivate()
  })

  it('does not save a configuration with other unsaved changes, and refuses one that is not JSON', async () => {
    const handlers = await setup()
    const capability = {
      kind: 'capability',
      capability: { name: 'speech', description: '', default: false, on: false },
    }
    const dirty = new stub.EditableDocument(
      stub.Uri.file('/ws/app/wear.config.json'),
      '{"appName": "A"}',
      true,
    )
    stub.state.documents.set('/ws/app/wear.config.json', dirty)
    await handlers.get('wear.toggleCapability')?.(capability, true)
    expect(dirty.text).toBe('{"appName": "A", "capabilities": { "speech": true }}')
    expect(dirty.saved).toBe(0)
    expect(stub.calls.statusMessages.pop()).toBe(
      'wear.js: speech set to true. Save wear.config.json and run Sync.',
    )
    const broken = new stub.EditableDocument(stub.Uri.file('/ws/app/wear.config.json'), '{"a": ')
    stub.state.documents.set('/ws/app/wear.config.json', broken)
    await handlers.get('wear.toggleCapability')?.(capability, true)
    expect(broken.text).toBe('{"a": ')
    expect(stub.calls.errors).toEqual(['wear.js: wear.config.json is not a valid JSON object.'])
    deactivate()
  })

  it('shows a spinner while wear sync runs and the result after', async () => {
    await setup()
    const syncItem = stub.calls.statusItems.find(item => item.name === 'wear.js sync')
    const task = createWearTask(
      { uri: stub.Uri.file('/ws/app'), name: 'app', index: 0 } as never,
      '/ws/app',
      'npx wear',
      { label: 'sync', args: [] },
    )
    const execution = { task: task as unknown as stub.Task }
    stub.listeners.taskStart.forEach(listener => listener({ execution }))
    expect(syncItem).toMatchObject({ text: '$(sync~spin) wear: syncing', visible: true })
    for (const listener of stub.listeners.taskEnd) {
      await listener({ execution, exitCode: 2 })
    }
    await settle()
    expect(syncItem?.text).toBe('$(error) wear: sync failed')
    deactivate()
  })

  it('creates an app with create-wear in the folder picked, and offers to open it', async () => {
    const handlers = await setup()
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-create-'))
    try {
      fs.mkdirSync(path.join(parent, 'taken'))
      fs.writeFileSync(path.join(parent, 'taken', 'file'), '')
      stub.state.openDialogAnswer = [stub.Uri.file(parent)]
      stub.state.inputBoxAnswer = 'taken'
      await handlers.get('wear.createApp')?.()
      expect(stub.calls.tasks).toHaveLength(0)
      stub.state.inputBoxAnswer = 'my-watch-app'
      await handlers.get('wear.createApp')?.()
      const [task] = stub.calls.tasks
      expect(task.name).toBe('wear: create my-watch-app')
      expect((task.execution as unknown as stub.ShellExecution).args).toEqual([
        'create',
        'wear@next',
        'my-watch-app',
      ])
      expect(task.execution.options).toEqual({ cwd: parent })
      stub.state.informationAnswer = 'Open Folder'
      for (const listener of stub.listeners.taskEnd) {
        await listener({ execution: { task }, exitCode: 0 })
      }
      expect(stub.calls.information).toEqual(['wear.js: created my-watch-app.'])
      expect(stub.calls.executed.find(call => call.id === 'vscode.openFolder')?.args).toEqual([
        stub.Uri.file(path.join(parent, 'my-watch-app')),
      ])
    } finally {
      fs.rmSync(parent, { recursive: true, force: true })
    }
    deactivate()
  })

  it('creates an app in a terminal when the window has no folder', async () => {
    stub.reset()
    activateWith()
    await settle()
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-create-'))
    try {
      stub.state.openDialogAnswer = [stub.Uri.file(parent)]
      stub.state.inputBoxAnswer = 'watch-app'
      await stub.handlers.get('wear.createApp')?.()
      expect(stub.calls.tasks).toHaveLength(0)
      expect(stub.calls.terminals).toEqual([
        {
          options: { name: 'wear: create watch-app', cwd: parent },
          sent: ['npm create wear@next watch-app'],
          shown: true,
        },
      ])
    } finally {
      fs.rmSync(parent, { recursive: true, force: true })
    }
    deactivate()
  })

  it('installs the CLI with the package manager of the lockfile', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-install-'))
    try {
      const app = path.join(root, 'watch')
      fs.mkdirSync(app)
      fs.writeFileSync(path.join(app, 'wear.config.json'), '{}')
      fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '')
      stub.reset()
      stub.state.workspaceFolders = [{ uri: stub.Uri.file(root), name: 'ws', index: 0 }]
      stub.state.findFiles = [stub.Uri.file(path.join(app, 'wear.config.json'))]
      activateWith('missing')
      await settle()
      expect(contextValue(STATE_CONTEXT)).toBe('noCli')
      await stub.handlers.get('wear.installCli')?.()
      const [task] = stub.calls.tasks
      expect(task.name).toBe('wear: install @wearjs/cli')
      expect((task.execution as unknown as stub.ShellExecution).command).toBe('pnpm')
      expect((task.execution as unknown as stub.ShellExecution).args).toEqual([
        'add',
        '--save-dev',
        '@wearjs/cli',
      ])
      expect(task.execution.options).toEqual({ cwd: app })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
    deactivate()
  })
})
