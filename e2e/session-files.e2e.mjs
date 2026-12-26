// Session files on the dev page: Save writes the session through the browser's
// download, without app data unless it is included; Open reads a file through
// the browser's file chooser and shows it read-only, with mapped frames that
// still open the editor; a file of another version is refused.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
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
  clickByText,
  clickPreview,
  clickTab,
  panelText,
  previewText,
  previewTitle,
  showActivity,
  showScreen,
  treeText,
} from './lib/inspector.mjs'

const BAR = '.wd-bar button'

await runSuite('session files on the dev page', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  // A button whose handler throws, so the session has an error with mapped frames.
  project.edit(source =>
    source.replace(
      '            WToggle({',
      `            WButton({ label: 'Explode', onTap: () => { throw new Error('e2e-file-boom') } }),
            WToggle({`,
    ),
  )
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-files-'))
  suite.cleanup(() => fs.rmSync(work, { recursive: true, force: true }))
  const downloads = path.join(work, 'downloads')
  fs.mkdirSync(downloads)
  // A stand-in editor named `code` that records the arguments it receives.
  const recorded = path.join(work, 'opened.txt')
  const editor = path.join(work, 'code')
  fs.writeFileSync(editor, `#!/bin/sh\nprintf '%s\\n' "$@" > '${recorded}'\n`, { mode: 0o755 })
  const opened = () => (fs.existsSync(recorded) ? fs.readFileSync(recorded, 'utf8') : '')
  const dev = await startDev(project, ['--editor', JSON.stringify(editor)])
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  await allowDownloads(browser, downloads)
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('session-files-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const boomLine =
    fs
      .readFileSync(project.appFile, 'utf8')
      .split('\n')
      .findIndex(line => line.includes('e2e-file-boom')) + 1
  const barText = () =>
    page.evaluate("(document.querySelector('.wd-root')?.innerText ?? '').replace(/\\s+/g, ' ')")
  // `name` replaces the suggested name, so two saves within a second get two files.
  const save = async (includeAppData, description, name) => {
    const before = sessionFiles(downloads)
    if (!(await clickByText(page, BAR, '^Save$'))) throw new Error('no Save button in the bar')
    await page.waitForExpression("!!document.querySelector('.wd-save')", 'the save form')
    if (name !== undefined)
      await page.evaluate(
        `(() => { const input = document.querySelector('.wd-save input[type=text]'); input.value = ${JSON.stringify(name)}; input.dispatchEvent(new Event('input')) })()`,
      )
    if (includeAppData)
      await page.evaluate(
        "(() => { const box = document.querySelector('.wd-save input[type=checkbox]'); box.click(); return box.checked })()",
      )
    if (!(await clickAsUser(page, '.wd-save button[type=submit]', '^Save$')))
      throw new Error('no Save button in the form')
    const file = await waitForDownload(downloads, /\.wear-session\.json$/, before, description)
    return { file, json: JSON.parse(fs.readFileSync(file, 'utf8')) }
  }
  const open = async file => {
    const chosen = chooseNextFile(page, file)
    if (!(await clickAsUser(page, BAR, '^Open$'))) throw new Error('no Open button in the bar')
    await chosen
  }

  let removed
  let included

  await suite.step('an error of the app is shown with its source position', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Workouts', 'the preview')
    await showScreen(page)
    await page.waitFor(
      async () => (await treeText(page)).includes('Outdoor Run'),
      'the inspector tree',
    )
    await page.waitFor(async () => /Explode/.test(await previewText(page)), 'the Explode button')
    await showActivity(page, 'Logs')
    if (!(await clickPreview(page, '^Explode'))) throw new Error('no "Explode" button')
    await page.waitFor(
      async () => new RegExp(`app/app\\.js:${boomLine}:\\d+`).test(await panelText(page)),
      `the Activity panel to map the error to app/app.js:${boomLine}`,
    )
  })

  await suite.step('Save writes the session without app data by default', async () => {
    removed = await save(false, 'the session file without app data')
    const { json } = removed
    if (json.format !== 'wearjs-session' || json.version !== 1 || json.appData !== 'removed')
      throw new Error(
        `unexpected header: ${JSON.stringify({ ...json, events: undefined, frames: undefined })}`,
      )
    const types = new Set(json.events.map(event => event.type))
    for (const type of ['hello', 'render', 'state', 'error'])
      if (!types.has(type)) throw new Error(`no ${type} event in the file: ${[...types]}`)
    const texts = stringsOf(json.events)
    for (const text of ['Outdoor Run', 'Pool Swim', 'Workouts'])
      if (texts.some(item => item.includes(text)))
        throw new Error(`the file holds the app text "${text}"`)
    if (!texts.includes('[removed]')) throw new Error('no text was replaced by its shape')
    if (!texts.some(text => text.includes('e2e-file-boom')))
      throw new Error('the error message is not in the file')
    const mapped = json.frames.find(
      frame => frame.resolved?.file === 'app/app.js' && frame.resolved.line === boomLine,
    )
    if (!mapped) throw new Error(`no frame mapped to app/app.js:${boomLine} in the file`)
    if (!/\.wear-session\.json$/.test(path.basename(removed.file)))
      throw new Error(`unexpected file name ${removed.file}`)
    await page.waitFor(
      async () => (await barText()).includes(`Saved as ${path.basename(removed.file)}.`),
      'the bar to say where the file went',
    )
  })

  await suite.step('Save with Include app data keeps the values', async () => {
    included = await save(true, 'the session file with app data', 'Workouts with data')
    if (!/^workouts-with-data-\d{8}T\d{6}\.wear-session\.json$/.test(path.basename(included.file)))
      throw new Error(`the file is not named after the name given: ${included.file}`)
    if (included.json.name !== 'Workouts with data' || included.json.appData !== 'included')
      throw new Error('the file does not carry its name or does not say it includes app data')
    if (!stringsOf(included.json.events).some(text => text.includes('Outdoor Run')))
      throw new Error('the file with app data does not hold the screen text')
  })

  await suite.step('Open shows the file read-only, with its name and time', async () => {
    await open(removed.file)
    await page.waitFor(async () => {
      const text = await barText()
      return (
        text.includes('Session file') &&
        text.includes(`Session file "${removed.json.name}", saved`) &&
        text.includes('Read-only') &&
        text.includes('App data was left out.')
      )
    }, 'the banner of the opened file')
    const buttons = await page.evaluate(
      "[...document.querySelectorAll('.wd-bar button')].map(b => b.textContent.trim())",
    )
    if (buttons.includes('Refresh') || buttons.includes('Save') || !buttons.includes('Close file'))
      throw new Error(`unexpected controls of a file: ${buttons.join(', ')}`)
    await clickTab(page, 'Screen')
    await page.waitFor(
      async () => (await treeText(page)).includes('[removed]'),
      'the tree of the file with its texts removed',
    )
    if ((await treeText(page)).includes('Outdoor Run'))
      throw new Error('the tree of the file shows app text')
  })

  await suite.step('a mapped frame of the file still opens the editor', async () => {
    await showActivity(page, 'Logs')
    const place = new RegExp(`app/app\\.js:${boomLine}:\\d+`)
    await page.waitFor(
      async () =>
        (await panelText(page)).includes('e2e-file-boom') && place.test(await panelText(page)),
      'the error of the file with its mapped frame',
    )
    if (!(await clickByText(page, '.wd-panel button.frame', `app/app\\.js:${boomLine}`)))
      throw new Error('no frame button in the file')
    await page.waitFor(
      () => new RegExp(`--goto\\n.*/app/app\\.js:${boomLine}:\\d+\\n`).test(opened()),
      `the editor to be started at app/app.js:${boomLine}; it recorded: ${JSON.stringify(opened())}`,
    )
  })

  await suite.step('Close file returns to the app', async () => {
    if (!(await clickByText(page, BAR, '^Close file$'))) throw new Error('no Close file button')
    await clickTab(page, 'Screen')
    await page.waitFor(
      async () =>
        !(await barText()).includes('Session file') &&
        (await treeText(page)).includes('Outdoor Run'),
      'the live session again',
    )
  })

  await suite.step('a file of another version is refused with the reason', async () => {
    const newer = path.join(work, 'newer.wear-session.json')
    fs.writeFileSync(newer, JSON.stringify({ ...removed.json, version: 2 }))
    await open(newer)
    await page.waitFor(
      async () =>
        (
          await page.evaluate(
            "document.querySelector('.wd-message[role=alert]')?.textContent ?? ''",
          )
        ).includes(
          'This session file has version 2; these tools open version 1. Open it with the wear.js tools that saved it.',
        ),
      'the refusal of the newer file',
    )
    if ((await barText()).includes('Session file'))
      throw new Error('the refused file replaced the app')
  })

  await suite.step('the page reported no error but the one the app threw', async () => {
    const errors = page.takeErrors().filter(error => !error.text.includes('e2e-file-boom'))
    if (errors.length > 0)
      throw new Error(`the dev page reported: ${errors.map(error => error.text).join(' ;; ')}`)
  })
})
