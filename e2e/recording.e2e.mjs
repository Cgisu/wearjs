// Record, Stop and Replay in the dev page, with a scripted device. The device
// plays the script it is sent in the CLI's scripted shell (the recorder in
// front of the app) and posts the records, as a watch does. Record reloads it
// to the recording form, Stop to the plain build and ends the recording, and
// Replay runs the folder again under Node as a session of the page: its
// screen is mirrored and the inspector reads it.
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { createDeviceClient } from './lib/device-client.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { recordScript } from './lib/recording.mjs'
import { runSuite } from './lib/suite.mjs'
import { chooseOption, previewText, showScreen, treeText } from './lib/inspector.mjs'

const TARGET = 'select[aria-label=Target]'
const MIRROR = '.wear-stage .wear-watch:not([hidden])'

/** The text of a toolbar control, or undefined while it is hidden or absent. */
const shown = (page, selector) =>
  page.evaluate(
    `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e && !e.hidden ? e.textContent.trim() : undefined })()`,
  )
const clickButton = (page, label) =>
  page.evaluate(
    `(() => { const b = [...document.querySelectorAll('.wear-toolbar button')].find(b => !b.hidden && b.textContent.trim() === ${JSON.stringify(label)}); if (b) b.click(); return Boolean(b) })()`,
  )
const hasButton = (page, label) =>
  page.evaluate(
    `[...document.querySelectorAll('.wear-toolbar button')].some(b => !b.hidden && b.textContent.trim() === ${JSON.stringify(label)})`,
  )

await runSuite('recording and replay in the page', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  const dev = await startDev(project, ['--devices'])
  suite.cleanup(() => dev.stop())
  const shell = project.shellFingerprint('wearos')
  const device = createDeviceClient({
    device: dev.device,
    platform: 'wearos',
    name: 'Scripted watch',
    scriptFromBundle: true,
    shell,
    recordScript: script => recordScript(project.dir, script, { platform: 'wearos' }),
  })
  suite.cleanup(() => device.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('recording-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )
  const folderOf = () => {
    const root = path.join(project.dir, '.wear/recordings')
    return fs.existsSync(root)
      ? fs.readdirSync(root).filter(name => fs.existsSync(path.join(root, name, 'header.json')))
      : []
  }

  await suite.step('Record is offered for a device and not for the web preview', async () => {
    await device.start()
    await page.waitFor(
      () => page.evaluate(`!document.querySelector('${TARGET}').hidden`),
      'the target selector',
    )
    if (await hasButton(page, 'Record')) throw new Error('Record is shown for the web preview')
    const label = await page.evaluate(
      `[...document.querySelector('${TARGET}').options].map(o => o.textContent.trim()).find(t => t.includes('Scripted watch'))`,
    )
    if (!(await chooseOption(page, TARGET, label))) throw new Error('could not choose the device')
    await page.waitFor(() => hasButton(page, 'Record'), 'the Record button')
    if (await hasButton(page, 'Stop')) throw new Error('Stop is shown before a recording starts')
  })

  await suite.step(
    'Record reloads the device to the recording form and shows the statement',
    async () => {
      if (!(await clickButton(page, 'Record'))) throw new Error('no Record button')
      await page.waitFor(() => hasButton(page, 'Stop'), 'the Stop button')
      const note = await page.waitFor(async () => {
        const text = await shown(page, '.wear-recording-note')
        return text && text.startsWith('recording ') && text.includes('.wear/recordings') && text
      }, 'the recording note with its statement')
      if (!/app's state and screens are left out/.test(note)) {
        throw new Error(`the statement does not say what is left out: ${note}`)
      }
      await device.waitForReload(() => true, 'the reload to the recording form')
      if (!device.script.text.includes('__wearRecorder')) {
        throw new Error('the device did not get the recorder')
      }
      await dev.waitForOutput(
        'recording Scripted watch to \\.wear/recordings/',
        'the recording to start',
      )
    },
  )

  let name
  await suite.step(
    'the records are written to the project and the page lists the folder',
    async () => {
      name = await page.waitFor(() => folderOf()[0], 'a recording folder')
      const records = fs
        .readFileSync(path.join(project.dir, '.wear/recordings', name, 'records.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
      if (records.length < 5) throw new Error(`only ${records.length} records were written`)
      const ignore = path.join(project.dir, '.wear/recordings/.gitignore')
      if (fs.readFileSync(ignore, 'utf8') !== '*\n')
        throw new Error('the folder does not ignore itself')
      await page.waitFor(
        () =>
          page.evaluate(
            `[...document.querySelectorAll('select[aria-label=Recording] option')].some(o => o.value === ${JSON.stringify(name)})`,
          ),
        'the recording in the page list',
      )
    },
  )

  await suite.step('Stop sends the plain build and ends the recording', async () => {
    const before = device.reloads.filter(item => item.restarted).length
    if (!(await clickButton(page, 'Stop'))) throw new Error('no Stop button')
    await device.waitForReload(
      () => device.reloads.filter(item => item.restarted).length > before,
      'the reload to the plain build',
    )
    if (device.script.text.includes('__wearRecorder'))
      throw new Error('the device still has the recorder')
    await dev.waitForOutput(`recording \\.wear/recordings/${name} ended`, 'the recording to end')
    await page.waitFor(() => hasButton(page, 'Record'), 'Record again')
    if (await hasButton(page, 'Stop')) throw new Error('Stop is still shown')
  })

  await suite.step(
    'Replay runs the recording again as a session that the page mirrors',
    async () => {
      if (!(await hasButton(page, 'Replay'))) throw new Error('Replay is not offered')
      if (!(await clickButton(page, 'Replay'))) throw new Error('no Replay button')
      const options = await page.waitFor(async () => {
        const found = await page.evaluate(
          `[...document.querySelector('${TARGET}').options].map(o => o.textContent.trim()).filter(t => t.includes('replay of'))`,
        )
        return found.length > 0 && found
      }, 'the replay in the target selector')
      if (options.length !== 1 || !options[0].includes(name)) {
        throw new Error(`unexpected replay targets: ${options.join(' | ')}`)
      }
      // No Record for the session of a replay.
      if (!(await chooseOption(page, TARGET, options[0])))
        throw new Error('could not choose the replay')
      await page.waitFor(
        async () => /swim/i.test(await previewText(page, MIRROR)),
        'the mirror to draw the replayed app',
      )
      if (await hasButton(page, 'Record')) throw new Error('Record is offered for a replay')
      await showScreen(page)
      await page.waitFor(
        async () => (await treeText(page)).length > 20 && !/Pulse/.test(await treeText(page)),
        'the inspector to read the replay',
      )
      const note = await page.waitFor(async () => {
        const text = await shown(page, '.wear-recording-note')
        return text && text.startsWith('replay of') && text
      }, 'the replay to report its end')
      if (!/no difference in \d+ entries/.test(note)) throw new Error(`the replay says: ${note}`)
      await dev.waitForOutput('\\[replay\\] no difference in', 'the replay report in the terminal')
    },
  )

  await suite.step(
    'the page shows the debugger address of a replay that waits for one',
    async () => {
      // Back to the web preview, so Replay with debugger is not mistaken for the first one.
      if (!(await chooseOption(page, TARGET, 'Web preview'))) {
        throw new Error('could not go back to the web preview')
      }
      if (!(await clickButton(page, 'Replay with debugger'))) throw new Error('no debugger button')
      const note = await page.waitFor(async () => {
        const text = await shown(page, '.wear-recording-note')
        return text && /waiting for a debugger on ws:\/\/127\.0\.0\.1:\d+\//.test(text) && text
      }, 'the debugger address in the page')
      // The replay is not run on until a client attaches; a second one is refused.
      if (await hasButton(page, 'Replay'))
        throw new Error(`Replay is offered during a replay: ${note}`)
    },
  )

  page.expectNoErrors()
})
