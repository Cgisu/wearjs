// The Chrome extension's panel page, built output, served over HTTP with the
// default Manifest V3 extension-page policy. `chrome.devtools` is simulated:
// `inspectedWindow.eval` is carried over the DevTools protocol to a second tab
// that shows a dev page. The extension is not loaded into the browser's own
// DevTools (see the README).
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { repoRoot } from './lib/env.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { startStaticServer } from './lib/static-server.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  clickDetailsAction,
  clickTab,
  clickTreeRow,
  panelText,
  previewTitle,
  treeText,
} from './lib/inspector.mjs'

// Overridable so the check can be pointed at another build of the panel.
const extensionDir = path.resolve(
  process.env.E2E_EXTENSION_DIR ?? path.join(repoRoot, 'packages/chrome-extension/dist'),
)
const DEFAULT_POLICY = "script-src 'self'; object-src 'self'"

/** The extension-page policy of the manifest, or the Manifest V3 default. */
const extensionPolicy = () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'))
  return manifest.content_security_policy?.extension_pages ?? DEFAULT_POLICY
}

// A stand-in for chrome.devtools, installed in the panel tab before its scripts run.
const SIMULATED_DEVTOOLS = `
(() => {
  let n = 0
  const pending = {}
  const navigated = []
  window.chrome = window.chrome || {}
  window.chrome.devtools = {
    inspectedWindow: { eval(expression, callback) { const id = ++n; pending[id] = callback; window.__evalInInspected(JSON.stringify({ id, expression })) } },
    panels: { themeName: 'dark', create() {}, setThemeChangeHandler(h) { window.__themeHandler = h } },
    network: { onNavigated: { addListener(f) { navigated.push(f) }, removeListener(f) { const i = navigated.indexOf(f); if (i >= 0) navigated.splice(i, 1) } } },
  }
  window.__evalResult = (id, value, info) => { const cb = pending[id]; delete pending[id]; if (cb) cb(info ? undefined : value, info || undefined) }
  window.__fireNavigated = url => navigated.slice().forEach(f => f(url))
  window.__fireTheme = name => window.__themeHandler && window.__themeHandler(name)
  window.__csp = []
  document.addEventListener('securitypolicyviolation', event => window.__csp.push(event.violatedDirective + ' ' + (event.blockedURI || 'inline')))
})()`

await runSuite('Chrome extension panel', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const panelServer = await startStaticServer({
    root: extensionDir,
    headers: { 'content-security-policy': extensionPolicy() },
  })
  suite.cleanup(() => panelServer.close())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())

  const app = await browser.newPage({ width: 1280, height: 760 })
  const panel = await browser.newPage({ width: 900, height: 760 })
  suite.onFailure(async () => {
    const shots = [
      await app.screenshot('extension-app-failure'),
      await panel.screenshot('extension-panel-failure'),
    ]
    return `screenshots: ${shots.join(', ')}`
  })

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
      const result = await app.send('Runtime.evaluate', { expression, returnByValue: true })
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
  await panel.send('Page.addScriptToEvaluateOnNewDocument', { source: SIMULATED_DEVTOOLS })

  const fireNavigated = () => panel.evaluate("window.__fireNavigated('http://127.0.0.1/')")
  const appTitle = () => previewTitle(app)

  await suite.step('the panel shows its empty state on a page without an app', async () => {
    await panel.navigate(`${panelServer.origin}/panel.html`)
    await panel.waitForExpression(
      "document.getElementById('wear-empty') && !document.getElementById('wear-empty').hidden && document.body.innerText.includes('No wear.js app on this page.') && document.body.innerText.includes('Open a page served by wear dev.')",
      'the empty-state explanation',
    )
    const link = await panel.evaluate("document.querySelector('#wear-empty a')?.href ?? ''")
    if (!/\/docs\/guide\/developer-tools\.md/.test(link))
      throw new Error(`the empty state has no link to the guide: "${link}"`)
    if ((await panel.evaluate("document.documentElement.getAttribute('data-scheme')")) !== 'dark')
      throw new Error('the empty state does not follow the dark DevTools theme')
    if ((await panel.evaluate("document.getElementById('wear-root').hidden")) !== true)
      throw new Error('the inspector is mounted without an app')
  })

  await suite.step('the panel mounts when the hook appears in the inspected page', async () => {
    await app.navigate(dev.url)
    await app.waitFor(
      async () => (await appTitle()) === 'Workouts',
      'the inspected page to show Workouts',
    )
    await fireNavigated()
    await panel.waitFor(
      async () => (await treeText(panel)).includes('Outdoor Run'),
      'the panel tree to show the render',
      { timeout: 20000 },
    )
    if ((await panel.evaluate("document.getElementById('wear-empty').hidden")) !== true)
      throw new Error('the empty state is still shown')
  })

  await suite.step('selecting a node in the panel outlines it in the inspected page', async () => {
    if (!(await clickTreeRow(panel, 'Show details')))
      throw new Error('no tree row for "Show details"')
    const path = await app.waitForExpression(
      "document.querySelector('.wear-watch .wear-highlight')?.getAttribute('data-wear-path')",
      'an outline in the inspected page',
    )
    if (path !== 'body.2') throw new Error(`the outlined node is ${path}, not the toggle (body.2)`)
  })

  await suite.step('an action from the panel navigates the app and the tree follows', async () => {
    if (!(await clickTreeRow(panel, 'Outdoor Run')))
      throw new Error('no tree row for "Outdoor Run"')
    await panel.waitFor(
      () => clickDetailsAction(panel, 'Select'),
      'a Select control in the details pane',
    )
    await app.waitFor(
      async () => (await appTitle()) === 'Outdoor Run',
      'the app to open the Outdoor Run screen',
    )
    await panel.waitFor(
      async () => /button\s*Finish/.test(await treeText(panel)),
      'the panel tree to follow to the detail screen',
    )
  })

  await suite.step('console output and app state reach the panel', async () => {
    const marker = `e2e-ext-${Date.now().toString(36)}`
    await clickTab(panel, 'Console')
    await app.evaluate(`console.log(${JSON.stringify(marker)})`)
    await panel.waitFor(
      async () => (await panelText(panel)).includes(marker),
      'the log line in the panel console',
    )
    await clickTab(panel, 'State')
    await panel.waitFor(
      async () =>
        /App state/.test(await panelText(panel)) && /details/.test(await panelText(panel)),
      'the State panel to show the app state',
    )
    await clickTab(panel, 'Tree')
  })

  await suite.step('reloading the inspected page resets and reattaches the panel', async () => {
    await app.evaluate('window.__e2e_loaded = true')
    await app.reload()
    await app.waitFor(
      async () =>
        (await appTitle()) === 'Workouts' && (await app.evaluate('window.__e2e_loaded')) !== true,
      'the inspected page to reload',
    )
    await fireNavigated()
    await panel.waitFor(
      async () => {
        const text = await treeText(panel)
        return text.includes('Outdoor Run') && !text.includes('Finish')
      },
      'the panel tree to show the reloaded home screen',
      { timeout: 20000 },
    )
  })

  await suite.step('the panel follows a DevTools theme change while open', async () => {
    const scheme = () =>
      panel.evaluate(
        "document.documentElement.getAttribute('data-scheme') + '/' + document.querySelector('.wd-root')?.getAttribute('data-scheme')",
      )
    if ((await scheme()) !== 'dark/dark') throw new Error(`the panel opens as ${await scheme()}`)
    await panel.evaluate("window.__fireTheme('default')")
    await panel.waitFor(async () => (await scheme()) === 'light/light', 'the panel to turn light')
    await panel.evaluate("window.__fireTheme('dark')")
    await panel.waitFor(async () => (await scheme()) === 'dark/dark', 'the panel to turn dark')
  })

  await suite.step('a page without an app brings the explanation back', async () => {
    await app.navigate('about:blank')
    await fireNavigated()
    await panel.waitForExpression(
      "!document.getElementById('wear-empty').hidden && document.getElementById('wear-root').hidden",
      'the empty state after navigating to a page without wear.js',
    )
    await app.navigate(dev.url)
    await fireNavigated()
    await panel.waitFor(
      async () =>
        (await treeText(panel)).includes('Outdoor Run') &&
        (await panel.evaluate("document.getElementById('wear-empty').hidden")),
      'the inspector to come back with the app',
      { timeout: 20000 },
    )
  })

  await suite.step(
    'the panel made protocol round trips and reported no CSP violation or error',
    async () => {
      if (evals === 0) throw new Error('the panel never evaluated anything in the inspected page')
      const violations = await panel.evaluate('window.__csp')
      if (violations.length > 0)
        throw new Error(
          `Content-Security-Policy violations in the panel page: ${violations.join(' ;; ')}`,
        )
      panel.expectNoErrors('the panel page')
      app.expectNoErrors('the inspected page')
    },
  )
})
