import * as vm from 'vm'
import {
  HOST_THEME_MESSAGE,
  createNonce,
  escapeHtml,
  failureHtml,
  previewCsp,
  previewHtml,
  startingHtml,
  panelScript,
  HOST_FILES_MESSAGE,
  SAVE_FILE_ACCEPTED_MESSAGE,
  SAVE_FILE_MESSAGE,
  SAVE_FILE_RESULT_MESSAGE,
} from './webview'

const FRAME = `http://127.0.0.1:5798/?embed=${'0f'.repeat(24)}`
const NONCE = 'bm9uY2Utbm9uY2Utbm9uY2U='

describe('the preview page', () => {
  it('carries exactly the documented policy', () => {
    const html = previewHtml(FRAME, NONCE)
    const policy = `default-src 'none'; frame-src http://127.0.0.1:5798; style-src 'unsafe-inline'; script-src 'nonce-${NONCE}'`
    expect(previewCsp('http://127.0.0.1:5798', NONCE)).toBe(policy)
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${policy}">`)
  })

  it('frames the embed URL and runs one script, allowed by its nonce', () => {
    const html = previewHtml(FRAME, NONCE)
    expect(html).toContain(`<iframe id="wear-frame" src="${FRAME}"`)
    expect(html.match(/<iframe/g)).toHaveLength(1)
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(html).toContain(`<script nonce="${NONCE}">`)
  })

  it('uses a fresh nonce for every page', () => {
    expect(createNonce()).not.toBe(createNonce())
    expect(createNonce()).toMatch(/^[A-Za-z0-9+/]{24}$/)
    const a = previewHtml(FRAME)
    const b = previewHtml(FRAME)
    expect(a).not.toBe(b)
  })

  it('uses the origin of a forwarded address as the frame source', () => {
    const forwarded = 'https://abc-5798.app.example.dev/?embed=t0k3n'
    expect(previewHtml(forwarded, NONCE)).toContain('frame-src https://abc-5798.app.example.dev;')
  })

  it('escapes the URL in the attribute', () => {
    const html = previewHtml('http://127.0.0.1:1/?a="><script>alert(1)</script>&b=\'', NONCE)
    expect(html).not.toContain('<script>alert')
    expect(html).toContain('&quot;&gt;&lt;script&gt;')
    expect(html).toContain('&amp;b=&#39;')
  })

  it('escapes text', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;',
    )
  })
})

describe('the panel script: theme', () => {
  type Posted = { message: unknown; origin: string }

  /** Run the script against a stand-in webview body and frame. */
  const run = (attributes: Record<string, string>, classes: string[]) => {
    const posted: Posted[] = []
    let onLoad: (() => void) | undefined
    let observer: (() => void) | undefined
    const body = {
      getAttribute: (name: string) => attributes[name] ?? null,
      classList: { contains: (name: string) => classes.includes(name) },
    }
    const frame = {
      contentWindow: {
        postMessage: (message: unknown, origin: string) => posted.push({ message, origin }),
      },
      addEventListener: (_type: string, listener: () => void) => {
        onLoad = listener
      },
    }
    const context = vm.createContext({
      // No editor API here: the theme part runs without one.
      window: { addEventListener: () => undefined },
      document: { body, getElementById: (id: string) => (id === 'wear-frame' ? frame : null) },
      MutationObserver: class {
        constructor(callback: () => void) {
          observer = callback
        }
        observe(): void {}
      },
    })
    vm.runInContext(panelScript('http://127.0.0.1:5798'), context)
    return {
      posted,
      load: () => onLoad?.(),
      change: (next: Record<string, string>, nextClasses: string[] = []) => {
        Object.keys(attributes).forEach(key => delete attributes[key])
        Object.assign(attributes, next)
        classes.splice(0, classes.length, ...nextClasses)
        observer?.()
      },
    }
  }

  const message = (theme: string): Posted => ({
    message: { type: HOST_THEME_MESSAGE, theme },
    origin: 'http://127.0.0.1:5798',
  })

  it('posts the theme kind to the frame origin when the frame loads and when it changes', () => {
    const relay = run({ 'data-vscode-theme-kind': 'vscode-dark' }, ['vscode-dark'])
    expect(relay.posted).toEqual([])
    relay.load()
    expect(relay.posted.map(p => JSON.parse(JSON.stringify(p)))).toEqual([message('vscode-dark')])
    relay.change({ 'data-vscode-theme-kind': 'vscode-dark' })
    expect(relay.posted).toHaveLength(1)
    relay.change({ 'data-vscode-theme-kind': 'vscode-high-contrast' })
    expect(JSON.parse(JSON.stringify(relay.posted[1]))).toEqual(message('vscode-high-contrast'))
  })

  it('falls back to the body classes, high contrast light before high contrast', () => {
    const relay = run({}, ['vscode-high-contrast', 'vscode-high-contrast-light'])
    relay.load()
    expect(JSON.parse(JSON.stringify(relay.posted[0]))).toEqual(
      message('vscode-high-contrast-light'),
    )
  })

  it('posts nothing without a known theme kind', () => {
    const relay = run({ 'data-vscode-theme-kind': 'solarized' }, [])
    relay.load()
    expect(relay.posted).toEqual([])
  })

  it('keeps a frame origin with markup from closing the script', () => {
    expect(panelScript('http://x</script>')).not.toContain('</script>')
  })
})

describe('the panel script: session files', () => {
  const FRAME_ORIGIN = 'http://127.0.0.1:5798'
  const WEBVIEW_ORIGIN = 'vscode-webview://0abc'

  /** Run the script with a stand-in editor API, frame, and webview window. */
  const run = () => {
    const toFrame: { message: unknown; origin: string }[] = []
    const toEditor: unknown[] = []
    let onLoad: (() => void) | undefined
    let onMessage: ((event: unknown) => void) | undefined
    const frameWindow = {
      postMessage: (message: unknown, origin: string) => toFrame.push({ message, origin }),
    }
    // The webview host, whose window the content cannot name: the editor sets
    // `window.parent` of webview content to the content's own window.
    const host = {}
    const webviewWindow: Record<string, unknown> = {
      location: { origin: WEBVIEW_ORIGIN },
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        if (type === 'message') onMessage = listener
      },
    }
    webviewWindow.parent = webviewWindow
    const frame = {
      contentWindow: frameWindow,
      addEventListener: (_type: string, listener: () => void) => {
        onLoad = listener
      },
    }
    const context = vm.createContext({
      acquireVsCodeApi: () => ({ postMessage: (message: unknown) => toEditor.push(message) }),
      window: webviewWindow,
      document: {
        body: { getAttribute: () => null, classList: { contains: () => false } },
        getElementById: (id: string) => (id === 'wear-frame' ? frame : null),
      },
      MutationObserver: class {
        observe(): void {}
      },
    })
    vm.runInContext(panelScript(FRAME_ORIGIN), context)
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
    return {
      load: () => onLoad?.(),
      fromFrame: (data: unknown, origin = FRAME_ORIGIN, source: unknown = frameWindow) =>
        onMessage?.({ data, origin, source }),
      fromEditor: (data: unknown, origin = WEBVIEW_ORIGIN, source: unknown = host) =>
        onMessage?.({ data, origin, source }),
      toFrame: () => plain(toFrame),
      toEditor: () => plain(toEditor),
      frameWindow,
    }
  }
  const request = { type: SAVE_FILE_MESSAGE, id: 'save-1', name: 'a.json', text: '{}' }

  it('tells the frame, at its origin, that the editor saves files when it loads', () => {
    const panel = run()
    panel.load()
    expect(panel.toFrame()).toEqual([
      { message: { type: HOST_FILES_MESSAGE, save: true }, origin: FRAME_ORIGIN },
    ])
  })

  it("relays a request of the frame's window and origin to the extension, with only its fields", () => {
    const panel = run()
    panel.fromFrame({ ...request, extra: 'dropped' })
    expect(panel.toEditor()).toEqual([request])
  })

  it('relays nothing from another origin or another window, and nothing of another type', () => {
    const panel = run()
    panel.fromFrame(request, 'http://127.0.0.1:9999')
    panel.fromFrame(request, FRAME_ORIGIN, {})
    panel.fromFrame(request, 'null')
    panel.fromFrame({ ...request, type: 'wear-host-theme' })
    panel.fromFrame({ ...request, id: '' })
    panel.fromFrame('text')
    expect(panel.toEditor()).toEqual([])
    expect(panel.toFrame()).toEqual([])
  })

  it('answers a request beyond the limits itself, as not saved', () => {
    const panel = run()
    panel.fromFrame({ ...request, name: 'n'.repeat(513) })
    panel.fromFrame({ ...request, id: 'save-2', text: 5 })
    expect(panel.toEditor()).toEqual([])
    expect(
      panel
        .toFrame()
        .map((item: { message: { id: string; saved: boolean }; origin: string }) => [
          item.message.id,
          item.message.saved,
          item.origin,
        ]),
    ).toEqual([
      ['save-1', false, FRAME_ORIGIN],
      ['save-2', false, FRAME_ORIGIN],
    ])
  })

  it("passes the extension's acceptance and answer to the frame's origin", () => {
    const panel = run()
    panel.fromEditor({ type: SAVE_FILE_ACCEPTED_MESSAGE, id: 'save-1', extra: 1 })
    panel.fromEditor({
      type: SAVE_FILE_RESULT_MESSAGE,
      id: 'save-1',
      saved: true,
      message: 'Saved as a.json.',
    })
    expect(panel.toFrame()).toEqual([
      { message: { type: SAVE_FILE_ACCEPTED_MESSAGE, id: 'save-1' }, origin: FRAME_ORIGIN },
      {
        message: {
          type: SAVE_FILE_RESULT_MESSAGE,
          id: 'save-1',
          saved: true,
          message: 'Saved as a.json.',
        },
        origin: FRAME_ORIGIN,
      },
    ])
  })

  it('passes on nothing that does not come from the webview host', () => {
    const panel = run()
    const answer = { type: SAVE_FILE_RESULT_MESSAGE, id: 'save-1', saved: true, message: 'x' }
    panel.fromEditor(answer, 'https://elsewhere.example')
    panel.fromEditor(answer, WEBVIEW_ORIGIN, null)
    // The frame cannot pass for the host, even from the webview's origin.
    panel.fromEditor(answer, WEBVIEW_ORIGIN, panel.frameWindow)
    panel.fromEditor({ type: SAVE_FILE_MESSAGE, id: 'save-1', name: 'a', text: '{}' })
    expect(panel.toFrame()).toEqual([])
  })
})

describe('the other pages', () => {
  it('shows a failure with the last lines of output, escaped, and frames nothing', () => {
    const html = failureHtml('The dev server exited with code 1.', [
      'Port 5180 is in use.',
      '<b>x</b>',
    ])
    expect(html).toContain('The preview is not running')
    expect(html).toContain('The dev server exited with code 1.')
    expect(html).toContain('Port 5180 is in use.\n&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('<script')
  })

  it('omits the output block when there is none', () => {
    expect(failureHtml('x', [])).not.toContain('<pre>')
  })

  it('shows the project while starting', () => {
    expect(startingHtml('my <app>')).toContain('my &lt;app&gt;')
  })
})
