import * as path from 'path'
import {
  editorTarget,
  fileMessage,
  sessionPanelCsp,
  sessionPanelHtml,
  sessionPanelScript,
  sessionPanelTitle,
} from './sessionfile'

const page = (text = JSON.stringify({ name: 'Run crash', events: [] })) =>
  sessionPanelHtml({
    text,
    scriptUri: 'vscode-webview://x/dist/inspector/devtools.js',
    styleUri: 'vscode-webview://x/dist/inspector/devtools.css',
    cspSource: 'vscode-webview://x',
    nonce: 'n0nce',
  })

describe('the session file panel', () => {
  it('loads the inspector from the extension and runs one script by its nonce', () => {
    const html = page()
    expect(sessionPanelCsp('vscode-webview://x', 'n0nce')).toBe(
      "default-src 'none'; script-src vscode-webview://x 'nonce-n0nce'; style-src vscode-webview://x 'unsafe-inline'; img-src vscode-webview://x data:; font-src vscode-webview://x",
    )
    expect(html).toContain('<script src="vscode-webview://x/dist/inspector/devtools.js"></script>')
    expect(html).toContain(
      '<link rel="stylesheet" href="vscode-webview://x/dist/inspector/devtools.css">',
    )
    expect(html).toContain('<script nonce="n0nce">')
    // Every other script element is either the inspector's file or data.
    const scripts = html.match(/<script[^>]*>/g) ?? []
    expect(scripts).toEqual([
      '<script type="application/json" id="wear-session">',
      '<script src="vscode-webview://x/dist/inspector/devtools.js">',
      '<script nonce="n0nce">',
    ])
  })

  it('carries the text of the file as data that cannot close its element', () => {
    const text = '{"name":"</script><script>alert(1)</script>"}\n'
    const html = page(text)
    expect(html).not.toContain('</script><script>alert(1)')
    const data = /<script type="application\/json" id="wear-session">([^<]*)<\/script>/.exec(html)
    expect(JSON.parse(data?.[1] ?? '')).toBe(text)
  })

  it('mounts the file read-only, follows the editor theme and posts the frames to open', () => {
    const script = sessionPanelScript()
    expect(script).toContain('WearDevtools.parseSessionFile(')
    expect(script).toContain('{ file: result.file }')
    expect(script).toContain("vscode.postMessage({ type: 'refused', message: result.message })")
    expect(script).toContain("vscode.postMessage({ type: 'opened', name: result.file.name })")
    expect(script).toContain("vscode.postMessage({ type: 'open'")
    expect(script).toContain("'vscode-high-contrast-light': 'high-contrast-light'")
    expect(sessionPanelTitle('Run crash')).toBe('wear.js Session: Run crash')
  })

  it('reads the report of the page about the file', () => {
    expect(fileMessage({ type: 'opened', name: 'Run' })).toEqual({ type: 'opened', name: 'Run' })
    expect(fileMessage({ type: 'refused', message: 'No.' })).toEqual({
      type: 'refused',
      message: 'No.',
    })
    for (const message of [{ type: 'opened' }, { type: 'refused', message: 1 }, null, 'x']) {
      expect(fileMessage(message)).toBeUndefined()
    }
  })

  it('opens a frame only inside the project, at the editor position', () => {
    const project = path.resolve('/ws/app')
    expect(
      editorTarget(project, { type: 'open', file: 'app/app.js', line: 12, column: 5 }),
    ).toEqual({
      file: path.join(project, 'app', 'app.js'),
      line: 11,
      column: 4,
    })
    expect(editorTarget(project, { type: 'open', file: 'app/app.js', line: 3 })).toEqual({
      file: path.join(project, 'app', 'app.js'),
      line: 2,
      column: 0,
    })
    for (const message of [
      { type: 'open', file: '../other/secret.js', line: 1 },
      { type: 'open', file: '/etc/hosts', line: 1 },
      { type: 'open', file: '', line: 1 },
      { type: 'open', file: 'app/app.js', line: 0 },
      { type: 'open', file: 'app/app.js', line: 1.5 },
      { type: 'open', file: 'app/app.js', line: 1, column: '2' },
      { type: 'other', file: 'app/app.js', line: 1 },
      null,
      'open',
    ]) {
      expect(editorTarget(project, message)).toBeUndefined()
    }
  })
})
