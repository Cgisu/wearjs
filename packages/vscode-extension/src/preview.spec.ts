import { EventEmitter } from 'events'
import { buildInvocation, previewCommand } from './cli'
import { PreviewManager } from './preview'
import type { ChildLike, PanelLike } from './preview'

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  stopped = false
}

class FakePanel implements PanelLike {
  webview = { html: '' }
  revealed = 0
  disposed = false
  private listeners: (() => void)[] = []
  onDidDispose(listener: () => void): void {
    this.listeners.push(listener)
  }
  reveal(): void {
    this.revealed += 1
  }
  dispose(): void {
    if (!this.disposed) {
      this.disposed = true
      this.listeners.forEach(listener => listener())
    }
  }
}

const EMBED = `http://127.0.0.1:5798/?embed=${'ab'.repeat(24)}`
const invocation = buildInvocation('npx wear', previewCommand())
const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

const setup = (options: { externalUri?: (url: string) => Promise<string> } = {}) => {
  const children: FakeChild[] = []
  const panels: FakePanel[] = []
  const spawned: [string, unknown][] = []
  const stopped: ChildLike[] = []
  const output: string[] = []
  const toolsSeen: [string, unknown][] = []
  const manager = new PreviewManager({
    spawn: (cwd, inv) => {
      spawned.push([cwd, inv])
      const child = new FakeChild()
      children.push(child)
      return child
    },
    stop: child => {
      ;(child as FakeChild).stopped = true
      stopped.push(child)
    },
    createPanel: () => {
      const panel = new FakePanel()
      panels.push(panel)
      return panel
    },
    externalUri: options.externalUri ?? (async url => url),
    output: {
      append: text => output.push(text),
      appendLine: line => output.push(`${line}\n`),
    },
    onTools: (dir, tools) => toolsSeen.push([dir, tools]),
  })
  return { manager, children, panels, spawned, stopped, output, toolsSeen }
}

const TOKEN = 'd4'.repeat(24)
const TOOLS = { base: 'http://127.0.0.1:5798', token: TOKEN }
const printTools = (child: FakeChild): void => {
  child.stdout.emit('data', `tools: http://127.0.0.1:5798 ${TOKEN}\n`)
}

const print = (child: FakeChild): void => {
  child.stdout.emit(
    'data',
    Buffer.from(`rebuilt in 3 ms\nwear dev: http://127.0.0.1:5798/\nembed: ${EMBED}\n`),
  )
}

describe('PreviewManager', () => {
  it('starts the server in the project and frames the embed URL once it prints', async () => {
    const { manager, children, panels, spawned, output } = setup()
    expect(manager.start('/p', 'p', invocation)).toBe('started')
    expect(spawned).toEqual([['/p', invocation]])
    expect(panels[0].webview.html).toContain('Starting the preview')
    expect(manager.isRunning('/p')).toBe(true)
    print(children[0])
    await flush()
    expect(panels[0].webview.html).toContain(`<iframe id="wear-frame" src="${EMBED}"`)
    expect(output.join('')).toContain('rebuilt in 3 ms')
  })

  it('passes the address through the external URI mapping', async () => {
    const seen: string[] = []
    const { manager, children, panels } = setup({
      externalUri: async url => {
        seen.push(url)
        return 'https://forwarded.example.dev/?embed=zz'
      },
    })
    manager.start('/p', 'p', invocation)
    print(children[0])
    await flush()
    expect(seen).toEqual([EMBED])
    expect(panels[0].webview.html).toContain('frame-src https://forwarded.example.dev;')
  })

  it('keeps one preview per project: a second start reveals the first', () => {
    const { manager, children, panels } = setup()
    manager.start('/p', 'p', invocation)
    expect(manager.start('/p', 'p', invocation)).toBe('already-running')
    expect(children).toHaveLength(1)
    expect(panels).toHaveLength(1)
    expect(panels[0].revealed).toBe(1)
    manager.start('/q', 'q', invocation)
    expect(children).toHaveLength(2)
  })

  it('stops the server when the panel is closed', () => {
    const { manager, children, panels, stopped } = setup()
    manager.start('/p', 'p', invocation)
    panels[0].dispose()
    expect(stopped).toEqual([children[0]])
    expect(manager.isRunning('/p')).toBe(false)
  })

  it('stops the server and closes the panel on the stop command', () => {
    const { manager, children, panels, stopped } = setup()
    manager.start('/p', 'p', invocation)
    expect(manager.stop('/p')).toBe(true)
    expect(stopped).toEqual([children[0]])
    expect(panels[0].disposed).toBe(true)
    expect(manager.stop('/p')).toBe(false)
  })

  it('stops every server on deactivation', () => {
    const { manager, stopped } = setup()
    manager.start('/p', 'p', invocation)
    manager.start('/q', 'q', invocation)
    manager.stopAll()
    expect(stopped).toHaveLength(2)
    expect(manager.isRunning('/p')).toBe(false)
  })

  it('reports an exit with the last lines of output', async () => {
    const { manager, children, panels } = setup()
    manager.start('/p', 'p', invocation)
    children[0].stderr.emit('data', 'Port 5180 is already in use.\n')
    children[0].emit('close', 1, null)
    const html = panels[0].webview.html
    expect(html).toContain('The preview is not running')
    expect(html).toContain('exited with code 1 before it printed its address')
    expect(html).toContain('Port 5180 is already in use.')
    expect(manager.isRunning('/p')).toBe(false)
  })

  it('reports a server that ends after it was shown', async () => {
    const { manager, children, panels } = setup()
    manager.start('/p', 'p', invocation)
    print(children[0])
    await flush()
    children[0].emit('close', 0, null)
    expect(panels[0].webview.html).toContain('exited with code 0.')
  })

  it('reports a CLI that cannot start', () => {
    const { manager, children, panels } = setup()
    manager.start('/p', 'p', invocation)
    children[0].emit('error', new Error('spawn npx ENOENT'))
    expect(panels[0].webview.html).toContain('spawn npx ENOENT')
    expect(panels[0].webview.html).toContain('wearjs.cliCommand')
  })

  it('reports a spawn that throws', () => {
    const manager = new PreviewManager({
      spawn: () => {
        throw new Error('no such directory')
      },
      stop: () => undefined,
      createPanel: () => new FakePanel(),
      externalUri: async url => url,
      output: { append: () => undefined, appendLine: () => undefined },
    })
    expect(manager.start('/p', 'p', invocation)).toBe('started')
    expect(manager.isRunning('/p')).toBe(false)
  })

  it('reuses the panel to start again after an exit', () => {
    const { manager, children, panels } = setup()
    manager.start('/p', 'p', invocation)
    children[0].emit('close', 1, null)
    expect(manager.start('/p', 'p', invocation)).toBe('started')
    expect(panels).toHaveLength(1)
    expect(children).toHaveLength(2)
    expect(panels[0].webview.html).toContain('Starting the preview')
  })

  it('ignores the events of a server that was stopped', async () => {
    const { manager, children, panels } = setup()
    manager.start('/p', 'p', invocation)
    manager.stop('/p')
    const before = panels[0].webview.html
    children[0].emit('close', null, 'SIGTERM')
    print(children[0])
    await flush()
    expect(panels[0].webview.html).toBe(before)
  })

  it('reports the routes of the server while it runs, and their end', async () => {
    const { manager, children, toolsSeen } = setup()
    manager.start('/p', 'p', invocation)
    const waiting = manager.whenTools('/p', 1000)
    print(children[0])
    printTools(children[0])
    expect(await waiting).toEqual(TOOLS)
    expect(manager.tools('/p')).toEqual(TOOLS)
    expect(await manager.whenTools('/p', 1000)).toEqual(TOOLS)
    expect(toolsSeen).toEqual([['/p', TOOLS]])
    children[0].emit('close', 0, null)
    expect(manager.tools('/p')).toBeUndefined()
    expect(toolsSeen).toEqual([
      ['/p', TOOLS],
      ['/p', undefined],
    ])
  })

  it('answers undefined for the routes when no server runs, it ends first, or time runs out', async () => {
    const { manager, children } = setup()
    expect(await manager.whenTools('/p', 1000)).toBeUndefined()
    manager.start('/p', 'p', invocation)
    const ended = manager.whenTools('/p', 1000)
    children[0].emit('close', 1, null)
    expect(await ended).toBeUndefined()
    manager.start('/p', 'p', invocation)
    expect(await manager.whenTools('/p', 5)).toBeUndefined()
  })

  it('starts another invocation in the same panel on restart', () => {
    const { manager, children, panels, stopped, toolsSeen } = setup()
    manager.start('/p', 'p', invocation)
    printTools(children[0])
    const target = buildInvocation('npx wear', {
      label: 'dev --target watchos',
      args: [{ value: 'dev', strong: false }],
    })
    expect(manager.start('/p', 'p', target, { restart: true })).toBe('started')
    expect(stopped).toEqual([children[0]])
    expect(children).toHaveLength(2)
    expect(panels).toHaveLength(1)
    expect(toolsSeen[toolsSeen.length - 1]).toEqual(['/p', undefined])
    expect(manager.isRunning('/p')).toBe(true)
  })

  it('shows a failure when the address cannot be forwarded', async () => {
    const { manager, children, panels } = setup({
      externalUri: async () => {
        throw new Error('tunnel refused')
      },
    })
    manager.start('/p', 'p', invocation)
    print(children[0])
    await flush()
    expect(panels[0].webview.html).toContain('tunnel refused')
  })
})
