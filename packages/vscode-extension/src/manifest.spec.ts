import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vscode from 'vscode'
import { activate, deactivate } from './extension'
import { COMMAND_IDS } from './commands'
import { buildExtension } from './build/build'
import { createWearTask, toShellArg } from './tasks'
import * as stub from '../test/vscode'

const packageDir = path.resolve(__dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const sibling = (...parts: string[]): string => path.resolve(packageDir, '..', ...parts)

const fakeContext = () => {
  const memento = new Map<string, unknown>()
  return {
    subscriptions: [] as { dispose(): unknown }[],
    workspaceState: {
      get: <T>(key: string): T | undefined => memento.get(key) as T | undefined,
      update: async (key: string, value: unknown) => void memento.set(key, value),
    },
  }
}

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
    activate(fakeContext() as unknown as vscode.ExtensionContext)
    expect([...stub.calls.commands].sort()).toEqual([...contributed].sort())
    expect(stub.calls.treeViews).toEqual(['wear.devices'])
    expect(stub.calls.collections.map(collection => collection.name)).toEqual(['wear'])
    expect(manifest.contributes.views.explorer.map((view: { id: string }) => view.id)).toEqual([
      'wear.devices',
    ])
    deactivate()
    expect(stub.calls.collections[0].disposed).toBe(true)
  })

  it('activates when the workspace holds a wear.config.json', () => {
    expect(manifest.activationEvents).toEqual(['workspaceContains:**/wear.config.json'])
  })

  it('declares the CLI setting with its default', () => {
    const setting = manifest.contributes.configuration.properties['wearjs.cliCommand']
    expect(setting.type).toBe('string')
    expect(setting.default).toBe('npx --no -- wear')
  })

  it('declares the identity the packaging tool needs', () => {
    expect(manifest.name).toBe('wearjs-vscode')
    expect(manifest.displayName).toBe('wear.js')
    expect(manifest.publisher).toBe('wearjs')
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
      const result = await buildExtension({
        packageDir,
        outDir: path.join(root, 'dist'),
        schemaPath: sibling('cli', 'schema', 'wear.config.schema.json'),
        buildersPath: sibling('ui', 'src', 'builders.ts'),
      })
      expect(result.files).toEqual([
        'extension.js',
        'icon.png',
        'schemas/wear.config.schema.json',
        'snippets/wear.json',
      ])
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
      expect(bundle).not.toContain('typescript')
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

describe('commands', () => {
  const setup = async () => {
    stub.reset()
    stub.state.workspaceFolders = [{ uri: stub.Uri.parse('file:///ws/app'), name: 'app', index: 0 }]
    stub.state.findFiles = [stub.Uri.parse('file:///ws/app/wear.config.json')]
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const original = stub.commands.registerCommand
    stub.commands.registerCommand = ((id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler)
      return original(id)
    }) as typeof stub.commands.registerCommand
    activate(fakeContext() as unknown as vscode.ExtensionContext)
    stub.commands.registerCommand = original
    return handlers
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
})
