// The Chrome extension loaded unpacked into a Chrome and run in that
// browser's own DevTools on a `wear dev` page: the panel is chosen in the
// DevTools window and driven there, with the real `chrome.devtools` channel.
// Not one of the `pnpm test:e2e` checks (see the README): run it with
// `pnpm test:e2e:chrome-devtools`.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { firstTabWithDevtools, showExtensionPanel } from './lib/chrome-devtools.mjs'
import { createDeviceClient } from './lib/device-client.mjs'
import { extensionDir } from './lib/extension-panel.mjs'
import {
  allowDownloads,
  chooseNextFile,
  clickAsUser,
  sessionFiles,
  stringsOf,
  waitForDownload,
} from './lib/files.mjs'
import {
  chooseOption,
  clickByText,
  clickDetailsAction,
  clickPreview,
  clickTab,
  clickTreeRow,
  panelText,
  previewText,
  previewTitle,
  treeText,
} from './lib/inspector.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { startStaticServer } from './lib/static-server.mjs'
import { runSuite } from './lib/suite.mjs'

const TARGET = '#wear-target'
const PLUGIN = '.wd-panel select[aria-label="Plugin to answer"]'
const METHOD = '.wd-panel input[aria-label="Method to answer"]'
const ANSWER = '.wd-panel select[aria-label="Answer of the call"]'
const RUN_TIMEOUT_MS = 240_000

// A bound on the whole run; the suite's own cleanup runs on SIGTERM.
setTimeout(() => {
  console.log(`# no result within ${RUN_TIMEOUT_MS / 1000} s, stopping`)
  process.kill(process.pid, 'SIGTERM')
}, RUN_TIMEOUT_MS).unref()

await runSuite("Chrome extension in the browser's own DevTools", async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  // A button that throws, and one that reads Storage and shows how the call
  // settled, with a count so that two equal results can be told apart.
  project.edit(source =>
    source
      .replace('state: { details: true },', "state: { details: true, loads: 0, loaded: 'none' },")
      .replace(
        '            WToggle({',
        `            WButton({ label: 'Explode', onTap: () => { throw new Error('e2e-devtools-boom') } }),
            WText('loaded ' + state.loads + ' ' + state.loaded),
            WButton({
              label: 'Load',
              onTap: () =>
                Storage.get({ key: 'goal' }).then(
                  () => set({ loads: state.loads + 1, loaded: 'ok' }),
                  error => set({ loads: state.loads + 1, loaded: String(error.code) }),
                ),
            }),
            WToggle({`,
      )
      .replace(
        "import { Haptics } from '@wearjs/plugin-haptics'",
        "import { Haptics } from '@wearjs/plugin-haptics'\nimport { Storage } from '@wearjs/plugin-storage'",
      )
      .concat("\nglobalThis.e2eDeviceMarker = 'e2e-devtools-device-marker'\n"),
  )
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-devtools-'))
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
  // A page without an app, for the panel's empty page.
  const plain = await startStaticServer({
    pages: { '/': '<!doctype html><title>No app</title><p>No app here</p>' },
  })
  suite.cleanup(() => plain.close())

  let browser
  let app
  let panel
  suite.onFailure(async () => {
    const shot = app ? await app.screenshot('chrome-devtools-app-failure').catch(() => '') : ''
    const text = panel
      ? await panel.evaluate("document.body?.innerText ?? ''").catch(error => error.message)
      : ''
    return `screenshot of the inspected page: ${shot}\n# text of the panel: ${String(text).slice(0, 1500)}\n# device commands: ${JSON.stringify(device.commands)}\n# terminal output of wear dev:\n${dev.output}`
  })

  const boomLine =
    fs
      .readFileSync(project.appFile, 'utf8')
      .split('\n')
      .findIndex(line => line.includes('e2e-devtools-boom')) + 1
  const panelBar = () =>
    panel.evaluate("(document.querySelector('.wd-root')?.innerText ?? '').replace(/\\s+/g, ' ')")

  await suite.step(
    'the unpacked extension loads and DevTools on the dev page shows its panel',
    async () => {
      browser = await launchBrowser({ extension: extensionDir })
      suite.cleanup(() => browser.close())
      if (!/^[a-p]{32}$/.test(browser.extensionId ?? ''))
        throw new Error(`unexpected extension id: ${browser.extensionId}`)
      await allowDownloads(browser, downloads)
      const tab = await firstTabWithDevtools(browser)
      app = tab.page
      await app.navigate(dev.url)
      await app.waitFor(async () => (await previewTitle(app)) === 'Workouts', 'the dev page')
      panel = await showExtensionPanel(tab.devtools, {
        extensionId: browser.extensionId,
        title: 'wear.js',
      })
      // The channel is the browser's own: DevTools gives the panel the inspected tab's id.
      const tabId = await panel.evaluate('chrome.devtools.inspectedWindow.tabId')
      if (typeof tabId !== 'number') throw new Error(`no inspected tab id: ${tabId}`)
    },
  )

  await suite.step('the panel shows the render tree of the preview', async () => {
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
      await clickTab(panel, 'Console')
      if (!(await clickPreview(app, '^Explode'))) throw new Error('no "Explode" button')
      const place = new RegExp(`app/app\\.js:${boomLine}:\\d+`)
      await panel.waitFor(async () => {
        const text = await panelText(panel)
        return text.includes('e2e-devtools-boom') && place.test(text)
      }, `the panel Console to map the error to app/app.js:${boomLine}`)
      if (/__wear\/app\.js/.test(await panelText(panel)))
        throw new Error('the panel shows a position of the served bundle')
      if (!(await clickByText(panel, '.wd-panel button.frame', `app/app\\.js:${boomLine}`)))
        throw new Error('no frame button in the panel')
      await panel.waitFor(
        () => new RegExp(`--goto\\n.*/app/app\\.js:${boomLine}:\\d+\\n`).test(opened()),
        `the editor to be started at app/app.js:${boomLine}; it recorded: ${JSON.stringify(opened())}`,
      )
    },
  )

  await suite.step('an answer set in the Bridge panel reaches the app', async () => {
    const loaded = async () => /loaded (\d+ \S+)/.exec(await previewText(app))?.[1] ?? ''
    const load = async expected => {
      if (!(await clickPreview(app, '^Load$'))) throw new Error('no Load button')
      await app.waitFor(
        async () => (await loaded()) === expected,
        `the preview to show "loaded ${expected}"`,
      )
    }
    await clickTab(panel, 'Bridge')
    await panel.waitForExpression(
      `[...(document.querySelector(${JSON.stringify(PLUGIN)})?.options ?? [])].some(o => o.value === 'Storage')`,
      'the answer form to offer the Storage plugin',
    )
    if (!(await chooseOption(panel, PLUGIN, 'Storage'))) throw new Error('no Storage option')
    const typed = await panel.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(METHOD)})
      if (!input) return false
      input.value = 'get'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    if (!typed) throw new Error('no method field')
    const answer = 'getNeedsKey (INVALID_ARGUMENT)'
    await panel.waitForExpression(
      `[...(document.querySelector(${JSON.stringify(ANSWER)})?.options ?? [])].some(o => o.textContent.trim() === ${JSON.stringify(answer)})`,
      `the answer list to offer "${answer}"`,
    )
    if (!(await chooseOption(panel, ANSWER, answer))) throw new Error(`could not choose ${answer}`)
    if (!(await clickByText(panel, '.wd-panel .answer-form button', '^Set answer$')))
      throw new Error('no Set answer button')
    const answers = () =>
      panel.evaluate(
        `[...document.querySelectorAll('.wd-panel .answer-list li .answer-text')].map(e => e.textContent.trim())`,
      )
    await panel.waitFor(
      async () => (await answers()).includes('Storage.get: INVALID_ARGUMENT, next call'),
      'the app to report the answer it holds',
    )
    await load('1 INVALID_ARGUMENT')
    await panel.waitFor(async () => (await answers()).length === 0, 'the answer to be used up')
    await load('2 ok')
    await clickTab(panel, 'Tree')
  })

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
    if (!options.includes('Web preview') || !options.some(o => o.includes('Scripted watch')))
      throw new Error(`unexpected targets: ${options.join(' | ')}`)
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
    },
  )

  await suite.step('an error the device reports is mapped in the panel', async () => {
    const sourceLine =
      fs
        .readFileSync(project.appFile, 'utf8')
        .split('\n')
        .findIndex(text => text.includes('e2e-devtools-device-marker')) + 1
    const rows = device.script.text.split('\n')
    const row = rows.findIndex(text => text.includes('e2e-devtools-device-marker'))
    if (row < 0) throw new Error('the marker is not in the served device bundle')
    const column = rows[row].indexOf('e2e-devtools-device-marker') + 1
    await clickTab(panel, 'Console')
    await device.reportError({
      name: 'TypeError',
      message: 'e2e-devtools-device-error',
      stack: `    at onTap (app.js:${row + 1}:${column})\n    at <eval> (app.js:1:1)`,
    })
    await panel.waitFor(async () => {
      const text = await panelText(panel)
      return (
        text.includes('e2e-devtools-device-error') &&
        new RegExp(`app/app\\.js:${sourceLine}:\\d+`).test(text)
      )
    }, `the panel Console to map the device error to app/app.js:${sourceLine}`)
    await clickTab(panel, 'Tree')
  })

  let saved
  await suite.step('Save in the panel writes the session file of the device', async () => {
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
    if (!(await chooseOption(panel, TARGET, 'Web preview')))
      throw new Error('no Web preview option')
    await panel.waitFor(
      async () => (await treeText(panel)).includes('Outdoor Run'),
      'the panel tree to show the page app again',
    )
  })

  await suite.step('Open in the panel shows the saved file on a page without an app', async () => {
    await app.navigate(plain.origin + '/')
    await panel.waitForExpression(
      "!document.getElementById('wear-empty').hidden && document.getElementById('wear-targets').hidden",
      'the empty page of the panel',
      { timeout: 20000 },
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
    await panel.waitFor(
      async () => (await treeText(panel)).includes('[removed]'),
      'the tree of the file',
    )
  })

  await suite.step('the panel kept to its policy and reported no error', async () => {
    const violations = await panel.evaluate('window.__csp')
    if (violations.length > 0)
      throw new Error(`Content-Security-Policy violations in the panel: ${violations.join(' ;; ')}`)
    panel.expectNoErrors('the panel')
    const errors = app.takeErrors().filter(error => !error.text.includes('e2e-devtools-boom'))
    if (errors.length > 0)
      throw new Error(
        `the inspected page reported: ${errors.map(error => error.text).join(' ;; ')}`,
      )
  })
})
