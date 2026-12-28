// The Chrome extension's panel page, built output, served over HTTP with the
// default Manifest V3 extension-page policy. `chrome.devtools` is simulated:
// `inspectedWindow.eval` is carried over the DevTools protocol to a second tab
// that shows a dev page. The extension is not loaded into the browser's own
// DevTools (see the README).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { openExtensionPanel, startExtensionServer } from './lib/extension-panel.mjs'
import {
  allowDownloads,
  chooseNextFile,
  clickAsUser,
  sessionFiles,
  waitForDownload,
} from './lib/files.mjs'
import { createProject, openOnDetail, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  clickByText,
  clickDetailsAction,
  clickTab,
  clickTreeRow,
  panelText,
  previewTitle,
  sendOpenRequest,
  showActivity,
  showScreen,
  treeText,
  waitForHistoryLine,
} from './lib/inspector.mjs'

await runSuite('Chrome extension panel', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  // The detail screen accepts open requests, for the panel's Open request form.
  project.edit(openOnDetail)
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const panelServer = await startExtensionServer()
  suite.cleanup(() => panelServer.close())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-panel-files-'))
  suite.cleanup(() => fs.rmSync(downloads, { recursive: true, force: true }))
  await allowDownloads(browser, downloads)

  const app = await browser.newPage({ width: 1280, height: 760 })
  const connection = await openExtensionPanel(browser, app, {
    origin: panelServer.origin,
    themeName: 'dark',
  })
  const { panel, fireNavigated } = connection
  suite.onFailure(async () => {
    const shots = [
      await app.screenshot('extension-app-failure'),
      await panel.screenshot('extension-panel-failure'),
    ]
    return `screenshots: ${shots.join(', ')}`
  })

  const appTitle = () => previewTitle(app)

  await suite.step('the panel shows its empty state on a page without an app', async () => {
    await connection.open()
    await panel.waitForExpression(
      "document.getElementById('wear-empty') && !document.getElementById('wear-empty').hidden && document.body.innerText.includes('No wear.js app on this page.') && document.body.innerText.includes('Open a page served by wear dev.')",
      'the empty-state explanation',
    )
    const link = await panel.evaluate("document.querySelector('#wear-empty a')?.href ?? ''")
    if (!/\/docs\/guide\/chrome-extension\.md$/.test(link))
      throw new Error(`the empty state has no link to the guide: "${link}"`)
    // The explanation is in the page's HTML; panel.js, the last script, sets the scheme.
    await panel.waitForExpression(
      "document.documentElement.hasAttribute('data-scheme')",
      'the panel script to set the colour scheme',
    )
    const scheme = await panel.evaluate("document.documentElement.getAttribute('data-scheme')")
    if (scheme !== 'dark') {
      const errors = await panel.evaluate('JSON.stringify(window.__errors)')
      const csp = await panel.evaluate('JSON.stringify(window.__csp)')
      throw new Error(
        `the empty state does not follow the dark DevTools theme (data-scheme ${scheme}; errors ${errors}; refused by the policy ${csp})`,
      )
    }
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
    await showScreen(panel)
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
    await showActivity(panel, 'Logs')
    await app.evaluate(`console.log(${JSON.stringify(marker)})`)
    await panel.waitFor(
      async () => (await panelText(panel)).includes(marker),
      'the log line in the panel',
    )
    await clickTab(panel, 'State')
    await panel.waitFor(
      async () =>
        /App state/.test(await panelText(panel)) && /details/.test(await panelText(panel)),
      'the State panel to show the app state',
    )
    await clickTab(panel, 'Screen')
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

  await suite.step(
    "the panel's Open request form opens a screen and its history shows the outcome",
    async () => {
      await clickTab(panel, 'Navigation')
      await panel.waitFor(
        () => sendOpenRequest(panel, { route: 'detail', params: '{"workout": "yoga"}' }),
        'the Open request form in the Navigation panel',
      )
      await app.waitFor(
        async () => (await appTitle()) === 'Yoga',
        'the app to open the Yoga screen',
      )
      await waitForHistoryLine(
        panel,
        /Opened home > detail open request from devtools for detail/,
        'the newest history line to read "Opened … open request from devtools for detail"',
      )
      if (!(await clickByText(panel, '.stack-pane button', '^Back$')))
        throw new Error('no Back button in the Navigation panel')
      await app.waitFor(
        async () => (await appTitle()) === 'Workouts',
        'the app to go back to Workouts',
      )
      await clickTab(panel, 'Screen')
    },
  )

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

  let saved
  await suite.step('Save in the panel downloads the session without app data', async () => {
    if (!(await clickByText(panel, '.wd-bar button', '^Save$'))) throw new Error('no Save button')
    await panel.waitForExpression("!!document.querySelector('.wd-save')", 'the save form')
    const before = sessionFiles(downloads)
    if (!(await clickAsUser(panel, '.wd-save button[type=submit]', '^Save$')))
      throw new Error('no Save button in the form')
    saved = await waitForDownload(downloads, /\.json$/, before, 'the panel download')
    const json = JSON.parse(fs.readFileSync(saved, 'utf8'))
    if (json.format !== 'wearjs-session' || json.appData !== 'removed')
      throw new Error(`unexpected file: ${JSON.stringify({ ...json, events: undefined })}`)
    if (!json.events.some(event => event.type === 'render'))
      throw new Error('the file holds no render')
    if (JSON.stringify(json.events).includes('Outdoor Run'))
      throw new Error('the file holds the screen text')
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

  await suite.step('a session file opens from the panel page without an app', async () => {
    await app.navigate('about:blank')
    await fireNavigated()
    await panel.waitForExpression(
      "!document.getElementById('wear-empty').hidden && document.getElementById('wear-root').hidden",
      'the empty page of the panel',
    )
    const chosen = chooseNextFile(panel, saved)
    if (!(await clickAsUser(panel, '#wear-open', 'Open a session file')))
      throw new Error('no Open a session file button')
    await chosen
    await panel.waitFor(
      async () =>
        /Session file ".*", saved .*Read-only/.test(
          await panel.evaluate("document.querySelector('.wd-root')?.innerText ?? ''"),
        ) && (await panel.evaluate("document.getElementById('wear-root').hidden")) === false,
      'the opened file in the panel',
    )
    if (!(await treeText(panel)).includes('[removed]'))
      throw new Error('the tree of the file does not show its removed texts')
    // Closing the file on a page without an app brings the explanation back.
    if (!(await clickByText(panel, '.wd-bar button', '^Close file$')))
      throw new Error('no Close file button')
    await panel.waitForExpression(
      "!document.getElementById('wear-empty').hidden && document.getElementById('wear-root').hidden",
      'the empty page after closing the file',
    )
  })

  await suite.step(
    'the panel made protocol round trips and reported no CSP violation or error',
    async () => {
      if (connection.evals() === 0)
        throw new Error('the panel never evaluated anything in the inspected page')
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
