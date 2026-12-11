import { EventEmitter } from 'events'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vscode from 'vscode'
import { activate, deactivate } from './extension'
import type { Runner } from './devices'
import type { ConfigFixProvider, ScreenLensProvider } from './providers'
import type { Transport } from './watchlogs'
import * as stub from '../test/vscode'

/** Quick fixes, the Preview lens and the watch logs, through activation and the editor stub. */

const TOKEN = 'ef'.repeat(24)
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}
const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
}

const fakeTransport = () => {
  const posts: { url: string; body: unknown }[] = []
  const streams: { url: string; feed: (text: string) => void; closed: boolean }[] = []
  const transport: Transport = {
    stream(url, onChunk) {
      const entry = { url, feed: onChunk, closed: false }
      streams.push(entry)
      return {
        close: () => {
          entry.closed = true
        },
      }
    },
    async postJson(url, body) {
      posts.push({ url, body })
      return { frames: [] }
    },
  }
  return { transport, posts, streams }
}

let root: string
const setup = (findings: unknown[] = []) => {
  stub.reset()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-features-'))
  fs.writeFileSync(
    path.join(root, 'wear.config.json'),
    JSON.stringify({ appId: 'com.example.a', appName: 'A', appDir: 'app' }, null, 2),
  )
  fs.mkdirSync(path.join(root, 'app'))
  stub.state.workspaceFolders = [{ uri: stub.Uri.file(root), name: 'ws', index: 0 }]
  const run: Runner = async invocation => {
    const args = invocation.args.map(arg => arg.value)
    if (args.includes('--version')) {
      return { code: 0, stdout: '0.1.0-alpha.1\n', stderr: '' }
    }
    if (args.includes('doctor')) {
      return { code: 1, stdout: `${JSON.stringify({ tools: [], config: findings })}\n`, stderr: '' }
    }
    return { code: 1, stdout: '', stderr: 'not in this test' }
  }
  const children: FakeChild[] = []
  const fake = fakeTransport()
  const context = {
    subscriptions: [] as { dispose(): unknown }[],
    workspaceState: { get: () => undefined, update: async () => undefined },
    asAbsolutePath: (relative: string) => path.join(__dirname, '..', relative),
  }
  activate(context as unknown as vscode.ExtensionContext, {
    run,
    transport: fake.transport,
    spawn: () => {
      const child = new FakeChild()
      children.push(child)
      return child
    },
  })
  return { children, ...fake }
}

const printUrls = (child: FakeChild): void => {
  child.stdout.emit(
    'data',
    `wear dev: http://127.0.0.1:5798/\nembed: http://127.0.0.1:5798/?embed=${'a1'.repeat(24)}\ntools: http://127.0.0.1:5798 ${TOKEN}\n`,
  )
}

afterEach(() => {
  deactivate()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('quick fixes', () => {
  const finding = {
    id: 'plugin-without-capability-health',
    level: 'problem',
    message: '@wearjs/plugin-health is a dependency but capabilities.health is off.',
    fix: 'Set "capabilities.health" to true in wear.config.json and run "wear sync".',
    path: ['capabilities', 'health'],
    edits: [{ path: ['capabilities', 'health'], value: true }],
  }

  it('offers the fix of a finding with edits and applies it with a minimal edit and a save', async () => {
    setup([finding])
    const file = path.join(root, 'wear.config.json')
    const document = new stub.EditableDocument(
      stub.Uri.file(file),
      '{\n  "appId": "com.example.a",\n  "capabilities": {\n    "health": false\n  }\n}\n',
    )
    stub.state.documents.set(file, document)
    stub.state.textDocuments = [document]
    for (const listener of stub.listeners.open) {
      listener(document)
    }
    // The doctor run waits for a quiet moment of 400 ms.
    await wait(500)
    await settle()
    const [registered] = stub.calls.actionProviders
    expect(registered.selector).toEqual({ scheme: 'file', pattern: '**/wear.config.json' })
    const provider = registered.provider as ConfigFixProvider
    const actions = provider.provideCodeActions(
      document as unknown as vscode.TextDocument,
      new stub.Range(3, 6, 3, 6) as unknown as vscode.Range,
      { diagnostics: [] } as unknown as vscode.CodeActionContext,
    )
    expect(actions.map(action => action.title)).toEqual([
      'Set "capabilities.health" to true in wear.config.json and run "wear sync"',
    ])
    // Away from the key, nothing is offered.
    expect(
      provider.provideCodeActions(
        document as unknown as vscode.TextDocument,
        new stub.Range(1, 0, 1, 0) as unknown as vscode.Range,
        { diagnostics: [] } as unknown as vscode.CodeActionContext,
      ),
    ).toEqual([])
    const command = actions[0].command as vscode.Command
    expect(command.command).toBe('wear.applyFix')
    await stub.handlers.get('wear.applyFix')?.(...(command.arguments ?? []))
    expect(document.text).toBe(
      '{\n  "appId": "com.example.a",\n  "capabilities": {\n    "health": true\n  }\n}\n',
    )
    expect(document.saved).toBe(1)
    expect(stub.calls.edits[0].replacements).toHaveLength(1)
  }, 10000)

  it('offers each alternative of a finding and applies the one on package.json', async () => {
    const alternatives = {
      id: 'capability-without-plugin-health',
      level: 'warning',
      message: 'capabilities.health is true but @wearjs/plugin-health is not in package.json.',
      fix: 'Add @wearjs/plugin-health to the dependencies, or set "capabilities.health" to false in wear.config.json.',
      path: ['capabilities', 'health'],
      fixes: [
        {
          title: 'Turn off capabilities.health',
          edits: [{ path: ['capabilities', 'health'], value: false }],
        },
        {
          title: 'Add @wearjs/plugin-health to package.json',
          edits: [
            {
              file: 'package.json',
              path: ['dependencies', '@wearjs/plugin-health'],
              value: '^0.1.0',
            },
          ],
        },
      ],
    }
    setup([alternatives])
    const file = path.join(root, 'wear.config.json')
    const config =
      '{\n  "appId": "com.example.a",\n  "capabilities": {\n    "health": true\n  }\n}\n'
    const document = new stub.EditableDocument(stub.Uri.file(file), config)
    const pkgFile = path.join(root, 'package.json')
    const pkgText = '{\n  "name": "a",\n  "dependencies": {}\n}\n'
    fs.writeFileSync(pkgFile, pkgText)
    const pkg = new stub.EditableDocument(stub.Uri.file(pkgFile), pkgText)
    stub.state.documents.set(file, document)
    stub.state.documents.set(pkgFile, pkg)
    stub.state.textDocuments = [document]
    for (const listener of stub.listeners.open) {
      listener(document)
    }
    await wait(500)
    await settle()
    const [registered] = stub.calls.actionProviders
    const provider = registered.provider as ConfigFixProvider
    const actions = provider.provideCodeActions(
      document as unknown as vscode.TextDocument,
      new stub.Range(3, 6, 3, 6) as unknown as vscode.Range,
      { diagnostics: [] } as unknown as vscode.CodeActionContext,
    )
    expect(actions.map(action => [action.title, action.isPreferred])).toEqual([
      ['Turn off capabilities.health', false],
      ['Add @wearjs/plugin-health to package.json', false],
    ])
    const command = actions[1].command as vscode.Command
    expect(command.arguments).toEqual([
      {
        file,
        findingId: 'capability-without-plugin-health',
        path: '["capabilities","health"]',
        index: 1,
      },
    ])
    await stub.handlers.get('wear.applyFix')?.(...(command.arguments ?? []))
    expect(pkg.text).toBe(
      '{\n  "name": "a",\n  "dependencies": {\n    "@wearjs/plugin-health": "^0.1.0"\n  }\n}\n',
    )
    expect(pkg.saved).toBe(1)
    expect(document.text).toBe(config)
    expect(document.saved).toBe(0)
    expect(stub.calls.information.some(line => line.includes('Install the dependencies'))).toBe(
      true,
    )
  }, 10000)
})

describe('the Preview lens', () => {
  const APP = `import { defineApp, WScreen } from '@wearjs/ui'
defineApp({
  state: {},
  screens: {
    home: () => WScreen({ title: 'Home', body: [] }),
    detail: ({ params }) => WScreen({ title: params.id, body: [] }),
  },
})
`

  const lensesOf = (file: string, text: string) => {
    const [registered] = stub.calls.lensProviders
    const document = new stub.EditableDocument(stub.Uri.file(file), text)
    return (registered.provider as ScreenLensProvider).provideCodeLenses(
      document as unknown as vscode.TextDocument,
    )
  }

  it('shows a lens above each screen in the app directory, and none elsewhere or when turned off', () => {
    setup()
    const file = path.join(root, 'app', 'app.js')
    fs.writeFileSync(file, APP)
    const lenses = lensesOf(file, APP)
    expect(lenses.map(lens => [lens.range.start.line, lens.command?.title])).toEqual([
      [4, 'Preview'],
      [5, 'Preview (needs params)'],
    ])
    expect(lenses[1].command?.arguments).toEqual([{ file, screenId: 'detail', needsParams: true }])
    expect(lensesOf(path.join(root, 'scripts', 'tool.js'), APP)).toEqual([])
    stub.settings['wearjs.codeLens.enabled'] = false
    expect(lensesOf(file, APP)).toEqual([])
    const [registered] = stub.calls.lensProviders
    expect(registered.selector).toEqual(
      ['javascript', 'typescript', 'javascriptreact', 'typescriptreact'].map(language => ({
        scheme: 'file',
        language,
      })),
    )
  })

  it('opens the preview and sends navigate through the dev server once it reports its routes', async () => {
    const { children, posts } = setup()
    const file = path.join(root, 'app', 'app.js')
    const showing = stub.handlers.get('wear.previewScreen')?.({
      file,
      screenId: 'home',
      needsParams: false,
    })
    await settle()
    expect(stub.calls.panels).toHaveLength(1)
    printUrls(children[0])
    await showing
    expect(posts).toEqual([
      {
        url: `http://127.0.0.1:5798/__wear/command?token=${TOKEN}`,
        body: { type: 'navigate', screenId: 'home' },
      },
    ])
    // A screen that needs params asks for them; the panel and server are reused.
    stub.state.inputBoxAnswer = '{"id": "run"}'
    await stub.handlers.get('wear.previewScreen')?.({ file, screenId: 'detail', needsParams: true })
    expect(children).toHaveLength(1)
    expect(posts[1].body).toEqual({ type: 'navigate', screenId: 'detail', params: { id: 'run' } })
    // Cancelled input: nothing is sent.
    stub.state.inputBoxAnswer = undefined
    await stub.handlers.get('wear.previewScreen')?.({ file, screenId: 'detail', needsParams: true })
    expect(posts).toHaveLength(2)
  })
})

describe('watch logs', () => {
  const data = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`

  it('follow the device sessions of the preview into their own channel, shown once on an error', async () => {
    const { children, streams } = setup()
    await stub.handlers.get('wear.openPreview')?.()
    await settle()
    expect(stub.calls.channels.map(channel => channel.name)).toEqual(['wear.js'])
    printUrls(children[0])
    expect(streams[0].url).toBe(
      `http://127.0.0.1:5798/__wear/events?token=${TOKEN}&client=observer`,
    )
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's1', name: 'Series 10' }] }))
    streams[1].feed(data({ type: 'log', at: 1, level: 'info', message: 'started' }))
    await settle()
    const watch = stub.calls.channels.find(channel => channel.name === 'wear.js: Watch')
    expect(watch?.lines).toEqual([expect.stringMatching(/\[Series 10\] info: started$/)])
    expect(watch?.shown).toBe(0)
    for (const at of [2, 3]) {
      streams[1].feed(data({ type: 'error', at, name: 'E', message: `m${at}` }))
    }
    await settle()
    expect(watch?.shown).toBe(1)
    // The server ends: the streams close.
    children[0].emit('close', 0, null)
    expect(streams.every(stream => stream.closed)).toBe(true)
  })
})

describe('saving a session from the preview', () => {
  it('answers a save request of the panel with the save dialog in the project and the file written', async () => {
    const { children } = setup()
    await stub.handlers.get('wear.openPreview')?.()
    await settle()
    printUrls(children[0])
    await settle()
    const panel = stub.calls.panels.find(item => item.viewType === 'wear.preview')
    expect(panel?.webview.html).toContain('type: "wear-host-files", save: true')
    stub.state.saveDialogAnswer = stub.Uri.file(path.join(root, 'sessions', 'run.json'))
    const text = JSON.stringify({ format: 'wearjs-session', version: 1 })
    await panel?.webview.post({
      type: 'wear-save-file',
      id: 'save-1',
      name: '../outside/run.wear-session.json',
      text,
    })
    expect(stub.calls.saveDialogs).toHaveLength(1)
    expect(stub.calls.saveDialogs[0].defaultUri?.fsPath).toBe(
      path.join(root, 'run.wear-session.json'),
    )
    expect(stub.calls.writes).toEqual([{ uri: stub.state.saveDialogAnswer, text }])
    expect(panel?.webview.posted).toEqual([
      { type: 'wear-save-file-accepted', id: 'save-1' },
      {
        type: 'wear-save-file-result',
        id: 'save-1',
        saved: true,
        message: 'Saved as sessions/run.json.',
      },
    ])
  })
})

describe('recording and replay', () => {
  const recordingsUrl = `http://127.0.0.1:5798/__wear/recording?token=${TOKEN}`
  const writeRecording = (name: string, entries: number): void => {
    const dir = path.join(root, '.wear', 'recordings', name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'header.json'), JSON.stringify({ platform: 'watchos' }))
    fs.writeFileSync(
      path.join(dir, 'records.jsonl'),
      Array.from({ length: entries }, (_, n) => `{"n":${n}}\n`).join(''),
    )
  }

  it('starts and stops the recording of the running preview with the routes of its page', async () => {
    const { children, posts } = setup()
    await stub.handlers.get('wear.startRecording')?.()
    expect(stub.calls.information[0]).toMatch(/no preview is running/)
    await stub.handlers.get('wear.openPreview')?.()
    await settle()
    printUrls(children[0])
    await stub.handlers.get('wear.startRecording')?.()
    await stub.handlers.get('wear.stopRecording')?.()
    expect(posts.map(post => [post.url, post.body])).toEqual([
      [recordingsUrl, { action: 'start' }],
      [recordingsUrl, { action: 'stop' }],
    ])
  })

  it('runs wear replay for the recording picked, and lists the recordings', async () => {
    setup()
    writeRecording('2026-12-03-1100-apple-watch', 3)
    writeRecording('2026-12-04-0905-apple-watch', 5)
    stub.state.quickPickAnswer = { label: '2026-12-04-0905-apple-watch' }
    await stub.handlers.get('wear.replayRecording')?.()
    expect(stub.calls.quickPicks[0]).toEqual([
      { label: '2026-12-04-0905-apple-watch', description: 'watchos, 5 entries' },
      { label: '2026-12-03-1100-apple-watch', description: 'watchos, 3 entries' },
    ])
    await stub.handlers.get('wear.listRecordings')?.()
    expect(stub.calls.tasks.map(task => task.name)).toEqual([
      'wear: replay 2026-12-04-0905-apple-watch',
      'wear: replay --list',
    ])
  })

  it('runs wear replay --to-scenario for the recording picked', async () => {
    setup()
    writeRecording('2026-12-04-0905-apple-watch', 5)
    stub.state.quickPickAnswer = { label: '2026-12-04-0905-apple-watch' }
    await stub.handlers.get('wear.writeScenario')?.()
    expect(stub.calls.quickPicks[0]).toEqual([
      { label: '2026-12-04-0905-apple-watch', description: 'watchos, 5 entries' },
    ])
    expect(stub.calls.tasks.map(task => task.name)).toEqual([
      'wear: replay 2026-12-04-0905-apple-watch --to-scenario',
    ])
  })

  it('attaches the debugger to the address the replay prints, and ends the replay with the session', async () => {
    const { children } = setup()
    writeRecording('2026-12-04-0905-apple-watch', 5)
    stub.state.quickPickAnswer = { label: '2026-12-04-0905-apple-watch', breakAt: 'error' }
    await stub.handlers.get('wear.replayWithDebugger')?.()
    expect(children).toHaveLength(1)
    children[0].stdout.emit(
      'data',
      'The replay stops before entry 4, the first the watch flagged error.\nWaiting for a debugger on ws://127.0.0.1:41233/3f1c\n',
    )
    await settle()
    expect(stub.calls.debugConfigurations).toEqual([
      expect.objectContaining({
        type: 'node',
        request: 'attach',
        port: 41233,
        websocketAddress: 'ws://127.0.0.1:41233/3f1c',
        localRoot: root,
      }),
    ])
    // The editor's JavaScript debugger reports the session as pwa-node.
    Object.assign(children[0], { pid: 4242 })
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      for (const listener of stub.listeners.debugEnd) {
        listener({ type: 'pwa-node', name: 'wear.js replay 2026-12-04-0905-apple-watch' })
      }
      expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM')
    } finally {
      kill.mockRestore()
    }
    children[0].emit('close', 0, null)
    await stub.handlers.get('wear.replayWithDebugger')?.()
    expect(children).toHaveLength(2)
  })
})
