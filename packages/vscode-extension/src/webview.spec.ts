import * as vm from 'vm'
import {
  HOST_THEME_MESSAGE,
  createNonce,
  escapeHtml,
  failureHtml,
  previewCsp,
  previewHtml,
  startingHtml,
  themeRelayScript,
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

describe('the theme relay script', () => {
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
      document: { body, getElementById: (id: string) => (id === 'wear-frame' ? frame : null) },
      MutationObserver: class {
        constructor(callback: () => void) {
          observer = callback
        }
        observe(): void {}
      },
    })
    vm.runInContext(themeRelayScript('http://127.0.0.1:5798'), context)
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
    expect(themeRelayScript('http://x</script>')).not.toContain('</script>')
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
