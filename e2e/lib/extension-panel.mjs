// The Chrome extension's panel page, built output, served over HTTP with the
// extension-page policy of its manifest, in a tab where `chrome.devtools` is
// simulated: `inspectedWindow.eval` is carried over the DevTools protocol to
// another tab (the inspected page). The Chrome DevTools check
// (`chrome-devtools.mjs`) loads the extension into the browser's own DevTools.
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from './env.mjs'
import { startStaticServer } from './static-server.mjs'

/** The built extension; `E2E_EXTENSION_DIR` points the checks at another build. */
export const extensionDir = path.resolve(
  process.env.E2E_EXTENSION_DIR ?? path.join(repoRoot, 'packages/chrome-extension/dist'),
)
const DEFAULT_POLICY = "script-src 'self'; object-src 'self'"

/** The extension-page policy of the manifest, or the Manifest V3 default. */
const extensionPolicy = () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'))
  return manifest.content_security_policy?.extension_pages ?? DEFAULT_POLICY
}

/** Serve the built extension with its extension-page policy on a free loopback port. */
export const startExtensionServer = () =>
  startStaticServer({
    root: extensionDir,
    headers: { 'content-security-policy': extensionPolicy() },
  })

// A stand-in for chrome.devtools, installed in the panel tab before its scripts run.
// `themeName` is what DevTools reports when the panel opens: 'default' or 'dark'.
const simulatedDevtools = themeName => `
(() => {
  let n = 0
  const pending = {}
  const navigated = []
  window.chrome = window.chrome || {}
  window.chrome.devtools = {
    inspectedWindow: { eval(expression, callback) { const id = ++n; pending[id] = callback; window.__evalInInspected(JSON.stringify({ id, expression })) } },
    panels: { themeName: ${JSON.stringify(themeName)}, create() {}, setThemeChangeHandler(h) { window.__themeHandler = h } },
    network: { onNavigated: { addListener(f) { navigated.push(f) }, removeListener(f) { const i = navigated.indexOf(f); if (i >= 0) navigated.splice(i, 1) } } },
  }
  window.__evalResult = (id, value, info) => { const cb = pending[id]; delete pending[id]; if (cb) cb(info ? undefined : value, info || undefined) }
  window.__fireNavigated = url => navigated.slice().forEach(f => f(url))
  window.__fireTheme = name => window.__themeHandler && window.__themeHandler(name)
  window.__csp = []
  window.__errors = []
  window.addEventListener('error', event => window.__errors.push(String(event.message)))
  window.addEventListener('unhandledrejection', event => window.__errors.push(String(event.reason)))
  document.addEventListener('securitypolicyviolation', event => window.__csp.push(event.violatedDirective + ' ' + (event.blockedURI || 'inline')))
})()`

/**
 * Open a tab for the panel and connect its simulated `chrome.devtools` to
 * `inspected`. The panel page itself is loaded with `open()`.
 *
 * @param {import('./browser.mjs').Browser} browser
 * @param {import('./browser.mjs').Page} inspected
 * @param {{ origin: string, themeName?: 'default' | 'dark', width?: number, height?: number }} options
 */
export async function openExtensionPanel(
  browser,
  inspected,
  { origin, themeName = 'dark', width = 900, height = 760 },
) {
  const panel = await browser.newPage({ width, height })
  let evals = 0
  await panel.send('Runtime.addBinding', { name: '__evalInInspected' })
  panel.on(async message => {
    if (message.method !== 'Runtime.bindingCalled' || message.params.name !== '__evalInInspected')
      return
    const { id, expression } = JSON.parse(message.params.payload)
    evals++
    let value = null
    let info = null
    try {
      const result = await inspected.send('Runtime.evaluate', { expression, returnByValue: true })
      if (result.exceptionDetails)
        info = {
          isException: true,
          value: String(
            result.exceptionDetails.exception?.description ?? result.exceptionDetails.text,
          ),
        }
      else value = result.result.value === undefined ? null : result.result.value
    } catch (error) {
      info = { isException: true, value: error.message }
    }
    // The answer goes back to the panel tab; the page may have navigated meanwhile.
    await panel
      .send('Runtime.evaluate', {
        expression: `window.__evalResult(${id}, ${JSON.stringify(value)}, ${JSON.stringify(info)})`,
      })
      .catch(() => undefined)
  })
  await panel.send('Page.addScriptToEvaluateOnNewDocument', {
    source: simulatedDevtools(themeName),
  })
  return {
    panel,
    /** Load the panel page, as DevTools does when the panel is first shown. */
    open: () => panel.navigate(`${origin}/panel.html`),
    /** Tell the panel the inspected tab navigated. */
    fireNavigated: () => panel.evaluate("window.__fireNavigated('http://127.0.0.1/')"),
    /** Change the DevTools theme while the panel is open: 'default' or 'dark'. */
    fireTheme: name => panel.evaluate(`window.__fireTheme(${JSON.stringify(name)})`),
    /** How many evaluations the panel asked for in the inspected tab. */
    evals: () => evals,
  }
}
