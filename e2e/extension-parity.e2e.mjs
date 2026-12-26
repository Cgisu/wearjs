// The Chrome extension's panel does what the dev page's inspector does: an
// error's frames are mapped to source files and open the editor, a device
// session listed by the page can be followed, and a session is saved to a file
// and opened again, also from the panel's empty page. The panel page is the
// built output with a simulated `chrome.devtools` (see extension-panel.e2e.mjs).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { createDeviceClient } from './lib/device-client.mjs'
import { openExtensionPanel, startExtensionServer } from './lib/extension-panel.mjs'
import {
  allowDownloads,
  chooseNextFile,
  clickAsUser,
  sessionFiles,
  stringsOf,
  waitForDownload,
} from './lib/files.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  chooseOption,
  chooseTarget,
  chosenTarget,
  clickByText,
  clickDetailsAction,
  clickPreview,
  clickTab,
  clickTreeRow,
  panelText,
  previewText,
  previewTitle,
  showActivity,
  showScreen,
  treeText,
  WEB_TARGET,
} from './lib/inspector.mjs'

const TARGET = '#wear-target'

await runSuite('Chrome extension panel on a par with the dev page', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  project.edit(source =>
    source
      .replace(
        '            WToggle({',
        `            WButton({ label: 'Explode', onTap: () => { throw new Error('e2e-panel-boom') } }),
            WToggle({`,
      )
      .concat("\nglobalThis.e2eDeviceMarker = 'e2e-panel-device-marker'\n"),
  )
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-panel-'))
  suite.cleanup(() => fs.rmSync(work, { recursive: true, force: true }))
  const downloads = path.join(work, 'downloads')
  fs.mkdirSync(downloads)
  const recorded = path.join(work, 'opened.txt')
  const editor = path.join(work, 'code')
  fs.writeFileSync(editor, `#!/bin/sh\nprintf '%s\\n' "$@" > '${recorded}'\n`, { mode: 0o755 })
  const opened = () => (fs.existsSync(recorded) ? fs.readFileSync(recorded, 'utf8') : '')

  const dev = await startDev(project, ['--devices', '--editor', JSON.stringify(editor)])
  suite.cleanup(() => dev.stop())
  const device = createDeviceClient({
    device: dev.device,
    platform: 'wearos',
    name: 'Scripted watch',
    scriptFromBundle: true,
    shell: project.shellFingerprint('wearos'),
  })
  suite.cleanup(() => device.stop())
  const panelServer = await startExtensionServer()
  suite.cleanup(() => panelServer.close())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  await allowDownloads(browser, downloads)

  const app = await browser.newPage({ width: 1280, height: 760 })
  const connection = await openExtensionPanel(browser, app, {
    origin: panelServer.origin,
    themeName: 'default',
  })
  const { panel, fireNavigated } = connection
  suite.onFailure(async () => {
    const shots = [
      await app.screenshot('extension-parity-app-failure'),
      await panel.screenshot('extension-parity-panel-failure'),
    ]
    return `screenshots: ${shots.join(', ')}\n# device commands: ${JSON.stringify(device.commands)}\n# terminal output of wear dev:\n${dev.output}`
  })

  const boomLine =
    fs
      .readFileSync(project.appFile, 'utf8')
      .split('\n')
      .findIndex(line => line.includes('e2e-panel-boom')) + 1
  const panelBar = () =>
    panel.evaluate("(document.querySelector('.wd-root')?.innerText ?? '').replace(/\\s+/g, ' ')")

  await suite.step('the panel mounts on the dev page', async () => {
    await connection.open()
    await app.navigate(dev.url)
    await app.waitFor(async () => (await previewTitle(app)) === 'Workouts', 'the dev page')
    await fireNavigated()
    await showScreen(panel)
    await panel.waitFor(
      async () => (await treeText(panel)).includes('Outdoor Run'),
      'the panel tree',
      { timeout: 20000 },
    )
  })

  await suite.step(
    'an error in the panel shows its source position and opens the editor',
    async () => {
      await app.waitFor(async () => /Explode/.test(await previewText(app)), 'the Explode button')
      await showActivity(panel, 'Logs')
      if (!(await clickPreview(app, '^Explode'))) throw new Error('no "Explode" button')
      const place = new RegExp(`app/app\\.js:${boomLine}:\\d+`)
      await panel.waitFor(async () => {
        const text = await panelText(panel)
        return text.includes('e2e-panel-boom') && place.test(text)
      }, `the panel to map the error to app/app.js:${boomLine}`)
      if (/__wear\/app\.js/.test(await panelText(panel)))
        throw new Error('the panel shows a position of the served bundle')
      if (!(await clickByText(panel, '.wd-panel button.frame', `app/app\\.js:${boomLine}`)))
        throw new Error('no frame button in the panel')
      await panel.waitFor(
        () => new RegExp(`--goto\\n.*/app/app\\.js:${boomLine}:\\d+\\n`).test(opened()),
        `the editor to be started at app/app.js:${boomLine}; it recorded: ${JSON.stringify(opened())}`,
      )
      await clickTab(panel, 'Screen')
    },
  )

  await suite.step('the panel lists the device session the page lists', async () => {
    if ((await panel.evaluate(`document.getElementById('wear-targets').hidden`)) !== true)
      throw new Error('the target selector shows without a device')
    await device.start()
    const options = await panel.waitFor(
      () =>
        panel.evaluate(
          `(() => { const s = document.querySelector('${TARGET}'); return s && !document.getElementById('wear-targets').hidden ? [...s.options].map(o => o.textContent.trim()) : false })()`,
        ),
      'the panel target selector to list the device',
    )
    if (!options.includes(WEB_TARGET) || !options.some(o => o.includes('Scripted watch')))
      throw new Error(`unexpected targets: ${options.join(' | ')}`)
    // The page shows a device that connects by itself. Here it goes back to its
    // own app, so that the panel and the page show different targets.
    await app.waitFor(
      async () => (await chosenTarget(app)) === 'Scripted watch',
      'the page to show the device',
    )
    await chooseTarget(app, WEB_TARGET)
  })

  await suite.step(
    'choosing the device points the panel at it and its commands reach it',
    async () => {
      const label = await panel.evaluate(
        `[...document.querySelector('${TARGET}').options].map(o => o.textContent.trim()).find(t => t.includes('Scripted watch'))`,
      )
      if (!(await chooseOption(panel, TARGET, label)))
        throw new Error(`could not choose "${label}"`)
      await panel.waitFor(
        async () =>
          /Pulse/.test(await treeText(panel)) && !(await treeText(panel)).includes('Outdoor Run'),
        'the panel tree to show the device render',
      )
      if (!(await clickTreeRow(panel, 'Stop'))) throw new Error('no tree row for "Stop"')
      await panel.waitFor(
        () => clickDetailsAction(panel, 'Tap'),
        'a Tap control in the details pane',
      )
      await device.waitForCommand(
        command => command.type === 'dispatchAction' && command.handlerId === 'h1',
        'the tap to arrive at the device',
      )
      // The page still shows its own app: nothing of the device is outlined there.
      const outlined = await app.evaluate("document.querySelectorAll('.wear-highlight').length")
      if (outlined !== 0) throw new Error('the page outlined a node of another target')
    },
  )

  await suite.step('an error the device reports is mapped in the panel', async () => {
    const sourceLine =
      fs
        .readFileSync(project.appFile, 'utf8')
        .split('\n')
        .findIndex(text => text.includes('e2e-panel-device-marker')) + 1
    const rows = device.script.text.split('\n')
    const row = rows.findIndex(text => text.includes('e2e-panel-device-marker'))
    if (row < 0) throw new Error('the marker is not in the served device bundle')
    const column = rows[row].indexOf('e2e-panel-device-marker') + 1
    await showActivity(panel, 'Logs')
    await device.reportError({
      name: 'TypeError',
      message: 'e2e-panel-device-error',
      stack: `    at onTap (app.js:${row + 1}:${column})\n    at <eval> (app.js:1:1)`,
    })
    await panel.waitFor(async () => {
      const text = await panelText(panel)
      return (
        text.includes('e2e-panel-device-error') &&
        new RegExp(`app/app\\.js:${sourceLine}:\\d+`).test(text)
      )
    }, `the panel to map the device error to app/app.js:${sourceLine}`)
    await clickTab(panel, 'Screen')
  })

  let saved
  await suite.step('Save in the panel writes the session of the device', async () => {
    if (!(await clickByText(panel, '.wd-bar button', '^Save$'))) throw new Error('no Save button')
    await panel.waitForExpression("!!document.querySelector('.wd-save')", 'the save form')
    const before = sessionFiles(downloads)
    if (!(await clickAsUser(panel, '.wd-save button[type=submit]', '^Save$')))
      throw new Error('no Save button in the form')
    saved = await waitForDownload(downloads, /\.wear-session\.json$/, before, 'the panel download')
    const json = JSON.parse(fs.readFileSync(saved, 'utf8'))
    if (json.appData !== 'removed') throw new Error('the panel saved app data without being asked')
    const hello = json.events.find(event => event.type === 'hello')
    if (hello?.appId !== 'com.example.scripted')
      throw new Error('the file is not the device session')
    if (stringsOf(json.events).some(text => text === 'Pulse' || text === 'Scripted screen'))
      throw new Error('the file holds the screen text of the device')
  })

  await suite.step('choosing the web preview again follows the page app', async () => {
    if (!(await chooseOption(panel, TARGET, WEB_TARGET)))
      throw new Error('no option for the app in the page')
    await panel.waitFor(
      async () => (await treeText(panel)).includes('Outdoor Run'),
      'the panel tree to show the page app again',
    )
  })

  await suite.step('a session file opens from the panel page without an app', async () => {
    await app.navigate('about:blank')
    await fireNavigated()
    await panel.waitForExpression(
      "!document.getElementById('wear-empty').hidden && document.getElementById('wear-targets').hidden",
      'the empty page of the panel',
    )
    const chosen = chooseNextFile(panel, saved)
    if (!(await clickAsUser(panel, '#wear-open', 'Open a session file')))
      throw new Error('no Open a session file button')
    await chosen
    await panel.waitFor(async () => {
      const text = await panelBar()
      return (
        text.includes('Session file "com.example.scripted on wearos", saved') &&
        text.includes('Read-only')
      )
    }, 'the opened file in the panel')
    if ((await panel.evaluate("document.getElementById('wear-root').hidden")) !== false)
      throw new Error('the inspector is hidden while a file is open')
    await panel.waitFor(
      async () => (await treeText(panel)).includes('[removed]'),
      'the tree of the file',
    )
  })

  await suite.step('the panel kept to its policy and reported no error', async () => {
    const violations = await panel.evaluate('window.__csp')
    if (violations.length > 0)
      throw new Error(
        `Content-Security-Policy violations in the panel page: ${violations.join(' ;; ')}`,
      )
    panel.expectNoErrors('the panel page')
    const errors = app.takeErrors().filter(error => !error.text.includes('e2e-panel-boom'))
    if (errors.length > 0)
      throw new Error(
        `the inspected page reported: ${errors.map(error => error.text).join(' ;; ')}`,
      )
  })
})
