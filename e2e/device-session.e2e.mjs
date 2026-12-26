// Device sessions in the dev page: a scripted device client, the target
// selector, the mirror, the inspector following the device, and a tap in the
// mirror reaching the device as a command.
import fs from 'node:fs'
import { launchBrowser } from './lib/browser.mjs'
import { createDeviceClient } from './lib/device-client.mjs'
import { sleep } from './lib/env.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  chooseOption,
  clickPreview,
  clickTab,
  clickTreeRow,
  panelText,
  previewText,
  previewTitle,
  sendOpenRequest,
  showActivity,
  showScreen,
  treeText,
  waitForHistoryLine,
} from './lib/inspector.mjs'

const TARGET = 'select[aria-label=Target]'
const MIRROR = '.wear-stage .wear-watch:not([hidden])'

await runSuite('device sessions', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  suite.cleanup(() => project.restore())
  // A token that survives bundling: the device's errors point at it.
  project.edit(source => `${source}\nglobalThis.e2eDeviceMarker = 'e2e-device-marker'\n`)
  const dev = await startDev(project, ['--devices'])
  suite.cleanup(() => dev.stop())
  if (!dev.device) throw new Error(`wear dev --devices printed no device line:\n${dev.output}`)

  // A development build of this project carries this fingerprint; the scripted devices say so.
  const shell = project.shellFingerprint('wearos')
  const device = createDeviceClient({
    device: dev.device,
    platform: 'wearos',
    name: 'Scripted watch',
    scriptFromBundle: true,
    shell,
  })
  suite.cleanup(() => device.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('device-session-failure')}\n# device commands: ${JSON.stringify(device.commands)}`,
  )

  await suite.step('the web preview and the inspector load first', async () => {
    await page.waitFor(
      async () => (await previewTitle(page)) === 'Workouts',
      'the web preview to show Workouts',
    )
    await showScreen(page)
    await page.waitFor(
      async () => (await treeText(page)).includes('Outdoor Run'),
      'the inspector tree to show the web preview',
    )
    const hidden = await page.evaluate(`document.querySelector('${TARGET}')?.hidden`)
    if (hidden !== true)
      throw new Error(
        `the target selector should be hidden while no device is connected (hidden=${hidden})`,
      )
  })

  await suite.step('the scripted device says hello and posts a render', async () => {
    await device.start()
    if (!device.session) throw new Error('the server did not return a session id')
  })

  await suite.step('the target selector appears and lists the device', async () => {
    const options = await page.waitFor(
      () =>
        page.evaluate(
          `(() => { const s = document.querySelector('${TARGET}'); return s && !s.hidden ? [...s.options].map(o => o.textContent.trim()) : false })()`,
        ),
      'the target selector to appear',
    )
    if (!options.some(o => /Web preview/.test(o)))
      throw new Error(`no web preview option: ${options.join(' | ')}`)
    if (!options.some(o => o.includes('Scripted watch')))
      throw new Error(`the device is not listed: ${options.join(' | ')}`)
  })

  await suite.step(
    'choosing the device mirrors it with its skin and points the inspector at it',
    async () => {
      const label = await page.evaluate(
        `[...document.querySelector('${TARGET}').options].map(o => o.textContent.trim()).find(t => t.includes('Scripted watch'))`,
      )
      if (!(await chooseOption(page, TARGET, label))) throw new Error(`could not choose "${label}"`)
      await page.waitFor(
        async () => (await previewTitle(page, MIRROR)) === 'Scripted screen',
        'the mirror to draw the device screen',
      )
      const frame = await page.evaluate(
        `document.querySelector('${MIRROR} .wear-device')?.className ?? ''`,
      )
      if (!/wear-skin-wearos/.test(frame))
        throw new Error(`the mirror does not use the Wear OS skin of the device: ${frame}`)
      await page.waitFor(
        async () => /Pulse/.test(await treeText(page)) && /Stop/.test(await treeText(page)),
        'the inspector tree to show the device render',
      )
      if ((await treeText(page)).includes('Outdoor Run'))
        throw new Error('the inspector still shows the web preview')
      const hiddenWeb = await page.evaluate(
        "document.querySelector('.wear-stage .wear-watch').hidden",
      )
      if (hiddenWeb !== true) throw new Error('the web preview is still visible next to the mirror')
    },
  )

  await suite.step('the inspector finds the device render valid against the schema', async () => {
    // Every tree row is selected in turn; the details pane flags a node type that is not in the
    // render-tree schema, an unknown prop (a `unknown` flag) and a missing required prop.
    const rows = await page.evaluate("document.querySelectorAll('[role=treeitem]').length")
    if (rows < 3)
      throw new Error(`the tree has ${rows} rows; expected the screen, the metric and the button`)
    const inspect = `(() => {
      const d = document.querySelector('.details-pane')
      if (!d || !d.querySelector('.details')) return false
      const clean = t => t.replace(/\\s+/g, ' ').trim()
      return { text: clean(d.innerText).slice(0, 80), notes: [...d.querySelectorAll('[role=note], .flag')].map(n => clean(n.textContent)) }
    })()`
    for (let i = 0; i < rows; i++) {
      await page.evaluate(`document.querySelectorAll('[role=treeitem]')[${i}].click()`)
      const shown = await page.waitFor(
        () => page.evaluate(inspect),
        `the details pane for tree row ${i + 1}`,
      )
      if (shown.notes.length > 0) {
        throw new Error(
          `the inspector flags row ${i + 1} (${shown.text}): ${shown.notes.join(' ; ')}`,
        )
      }
    }
  })

  await suite.step(
    'a tap in the mirror reaches the device as a dispatchAction command',
    async () => {
      if (!(await clickPreview(page, '^Stop$', MIRROR)))
        throw new Error(`no Stop button in the mirror: ${await previewText(page, MIRROR)}`)
      const command = await device.waitForCommand(
        c => c.type === 'dispatchAction',
        'a dispatchAction command at the device',
      )
      if (command.handlerId !== 'h1')
        throw new Error(
          `the command names handler ${command.handlerId}, not h1: ${JSON.stringify(command)}`,
        )
    },
  )

  await suite.step('an action from the inspector reaches the device too', async () => {
    const before = device.commands.filter(c => c.type === 'dispatchAction').length
    if (!(await clickTreeRow(page, 'Stop'))) throw new Error('no Stop row in the tree')
    await page.waitFor(
      () =>
        page.evaluate(
          "[...document.querySelectorAll('.details-pane button')].some(b => b.textContent.trim() === 'Tap') && ([...document.querySelectorAll('.details-pane button')].find(b => b.textContent.trim() === 'Tap').click(), true)",
        ),
      'a Tap control in the details pane',
    )
    await device.waitForCommand(
      () => device.commands.filter(c => c.type === 'dispatchAction').length > before,
      'a second dispatchAction command at the device',
    )
  })

  await suite.step(
    'an editor command reaches the device on show as the protocol command',
    async () => {
      // The page's own token, which `--embed` prints on its tools line.
      const html = await (await fetch(dev.url)).text()
      const token = /events\?token=([0-9a-f]+)/.exec(html)?.[1]
      if (!token) throw new Error('no page token in the page')
      const origin = new URL(dev.url).origin
      const response = await fetch(`${origin}/__wear/command?token=${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ type: 'navigate', screenId: 'e2e-screen', params: { n: 1 } }),
      })
      if (response.status !== 204) throw new Error(`the command route answered ${response.status}`)
      const command = await device.waitForCommand(
        c => c.type === 'navigate',
        'a navigate command at the device',
      )
      if (command.screenId !== 'e2e-screen' || command.params?.n !== 1)
        throw new Error(`unexpected command ${JSON.stringify(command)}`)
    },
  )

  await suite.step(
    "the inspector's Open request form reaches the device, and the device's outcome is shown",
    async () => {
      await clickTab(page, 'Navigation')
      await page.waitFor(
        () =>
          sendOpenRequest(page, {
            route: 'e2e-open',
            params: '{"n": 2}',
            detail: '{"note": "e2e"}',
          }),
        'the Open request form in the Navigation panel',
      )
      const command = await device.waitForCommand(
        c => c.type === 'navigate' && c.screenId === 'e2e-open',
        'the open request at the device as a navigate command',
      )
      if (
        command.params?.n !== 2 ||
        command.open?.source !== 'devtools' ||
        command.open?.detail?.note !== 'e2e'
      )
        throw new Error(`the command lost a field of the request: ${JSON.stringify(command)}`)
      // The device's app answers as a guard that refused the screen would.
      await device.postEvents([
        {
          type: 'navigation',
          at: Date.now(),
          stack: [{ screenId: 'home', params: {} }],
          reason: 'blocked',
          open: { source: 'devtools', route: 'e2e-open', outcome: 'refused' },
        },
      ])
      await waitForHistoryLine(
        page,
        /Refused home open request from devtools for e2e-open/,
        'the newest history line to read "Refused … open request from devtools for e2e-open"',
      )
      await clickTab(page, 'Screen')
    },
  )

  await suite.step(
    'an error the device reports shows its source file and line in the Activity panel and the terminal',
    async () => {
      const sourceLine =
        fs
          .readFileSync(project.appFile, 'utf8')
          .split('\n')
          .findIndex(text => text.includes('e2e-device-marker')) + 1
      if (sourceLine < 1) throw new Error('the marker is not in the app source')
      // The position of the marker in the text the device runs, as an engine would print it.
      const rows = device.script.text.split('\n')
      const row = rows.findIndex(text => text.includes('e2e-device-marker'))
      if (row < 0) throw new Error('the marker is not in the served device bundle')
      const column = rows[row].indexOf('e2e-device-marker') + 1
      await showActivity(page, 'Logs')

      await device.reportError({
        name: 'TypeError',
        message: 'e2e-device-quickjs',
        stack: [
          `    at onTap (app.js:${row + 1}:${column})`,
          '    at map (native)',
          '    at <eval> (app.js:1:1)',
        ].join('\n'),
      })
      const place = new RegExp(`app/app\\.js:${sourceLine}:\\d+`)
      await page.waitFor(async () => {
        const text = await panelText(page)
        return text.includes('e2e-device-quickjs') && place.test(text)
      }, `the Activity panel to show the error with app/app.js:${sourceLine}:<column>`)
      await dev.waitForOutput(
        `\\[Scripted watch:error\\] TypeError: e2e-device-quickjs \\(app/app\\.js:${sourceLine}:\\d+\\)`,
        'the terminal line for the QuickJS error',
      )

      // A stack that gives lines only.
      await device.reportError({
        message: 'e2e-device-line-only',
        stack: `    at app/app.js:${row + 1}\n    at app/app.js:1`,
      })
      await page.waitFor(async () => {
        const text = await panelText(page)
        return (
          text.includes('e2e-device-line-only') &&
          new RegExp(`app/app\\.js:${sourceLine}(?!:)`).test(text)
        )
      }, `the Activity panel to show the error with app/app.js:${sourceLine} and no column`)
      await dev.waitForOutput(
        `\\[Scripted watch:error\\] Error: e2e-device-line-only \\(app/app\\.js:${sourceLine}\\)`,
        'the terminal line for the error without a column',
      )
      const shown = (await panelText(page)).replace(/app\/app\.js/g, '')
      if (/\bapp\.js:\d/.test(shown))
        throw new Error(`the Activity panel shows a position of the device bundle: ${shown}`)
      await clickTab(page, 'Screen')
    },
  )

  await suite.step(
    'saving a source file reloads the device and the mirror shows its new render',
    async () => {
      project.edit(source => source.replace("title: 'Workouts'", "title: 'Sessions'"))
      // The device is told about the new build, fetches it, checks its id and says hello again.
      const reload = await device.waitForReload(
        item => item.status === 200,
        'the device to fetch the new bundle after the edit',
      )
      if (reload.id !== reload.bundle)
        throw new Error(
          `the bundle carries build ${reload.id}, the instruction named ${reload.bundle}`,
        )
      if (reload.bytes < 1000)
        throw new Error(
          `the device bundle is only ${reload.bytes} bytes: ${JSON.stringify(reload)}`,
        )
      await dev.waitForOutput(
        `device build ${reload.bundle} .*reload sent to 1 session`,
        'the terminal to report the reload',
      )
      // The page reloads on a source change and starts on the web preview; choose the device again.
      await page.waitFor(
        async () => (await previewTitle(page)) === 'Sessions',
        'the page to reload with the edited title',
      )
      const label = await page.waitFor(
        () =>
          page.evaluate(
            `(() => { const s = document.querySelector('${TARGET}'); return s && !s.hidden ? [...s.options].map(o => o.textContent.trim()).find(t => t.includes('Scripted watch')) : false })()`,
          ),
        'the device to be listed again after its hello',
      )
      if (!(await chooseOption(page, TARGET, label))) throw new Error(`could not choose "${label}"`)
      await page.waitFor(
        async () =>
          (await previewTitle(page, MIRROR)) === `Scripted screen (build ${reload.bundle})`,
        'the mirror to draw the render of the reloaded device',
      )
      await page.waitFor(
        async () => /Pulse/.test(await treeText(page)),
        'the inspector to show the reloaded device',
      )
    },
  )

  await suite.step(
    'a device that connects after the edit is brought up to date at once',
    async () => {
      const late = createDeviceClient({
        device: dev.device,
        platform: 'wearos',
        name: 'Late watch',
        clientId: 'e2e-late-device',
        shell,
      })
      suite.cleanup(() => late.stop())
      await late.start()
      // Its hello carries no build (it runs its built-in script), so its first poll brings the instruction.
      const loaded = await late.waitForReload(
        item => item.status === 200,
        'the late device to be told to reload',
      )
      if (loaded.id !== loaded.bundle || loaded.bytes < 1000)
        throw new Error(`the late device got an unexpected bundle: ${JSON.stringify(loaded)}`)
      if (late.reloads.length !== 1)
        throw new Error(`the late device reloaded ${late.reloads.length} times, expected once`)
      await late.stop()
    },
  )

  await suite.step(
    'a device built from another native project keeps its script, and the terminal says why',
    async () => {
      const old = createDeviceClient({
        device: dev.device,
        platform: 'wearos',
        name: 'Old watch',
        clientId: 'e2e-old-device',
        shell: '0123456789abcdef',
      })
      suite.cleanup(() => old.stop())
      await old.start()
      await dev.waitForOutput(
        'The app on Old watch was built from an older native project than this one',
        'the refused reload in the terminal',
      )
      await sleep(1500) // two long-poll rounds: a reload would have arrived by now
      if (old.reloads.length !== 0)
        throw new Error(`the old device was reloaded: ${JSON.stringify(old.reloads)}`)
      await old.stop()
    },
  )

  await suite.step(
    'a device of another developer-tools protocol gets the banner and no command',
    async () => {
      const future = createDeviceClient({
        device: dev.device,
        platform: 'wearos',
        name: 'Future watch',
        clientId: 'e2e-future-device',
        shell,
        protocolVersion: 2,
      })
      suite.cleanup(() => future.stop())
      await future.start()
      const label = await page.waitFor(
        () =>
          page.evaluate(
            `[...document.querySelector('${TARGET}').options].map(o => o.textContent.trim()).find(t => t.includes('Future watch')) ?? false`,
          ),
        'the future device in the target selector',
      )
      if (!(await chooseOption(page, TARGET, label))) throw new Error(`could not choose "${label}"`)
      const banner = await page.waitFor(
        () => page.evaluate("document.querySelector('.wd-banner')?.textContent.trim() || false"),
        'the compatibility banner',
      )
      if (!banner.startsWith('This app speaks developer-tools protocol 2; these tools speak 1.'))
        throw new Error(`unexpected banner: ${banner}`)
      await page.waitFor(
        async () => (await panelText(page)).includes('These tools cannot read this app.'),
        'the open panel to say why it shows nothing',
      )
      const refresh = await page.evaluate(
        "[...document.querySelectorAll('.wd-bar button')].find(b => b.textContent.trim() === 'Refresh')?.disabled",
      )
      if (refresh !== true) throw new Error(`Refresh is not disabled (disabled=${refresh})`)
      await page.waitFor(
        async () => /^Scripted screen/.test(await previewTitle(page, MIRROR)),
        'the mirror to draw the device screen',
      )
      if (!(await clickPreview(page, '^Stop$', MIRROR)))
        throw new Error(`no Stop button in the mirror: ${await previewText(page, MIRROR)}`)
      await sleep(1500) // two long-poll rounds: a command would have arrived by now
      if (future.commands.length !== 0)
        throw new Error(`the device got commands: ${JSON.stringify(future.commands)}`)
      await future.stop()
    },
  )

  await suite.step('choosing the web preview again restores it', async () => {
    const label = await page.evaluate(
      `[...document.querySelector('${TARGET}').options].map(o => o.textContent.trim()).find(t => /Web preview/.test(t))`,
    )
    if (!(await chooseOption(page, TARGET, label)))
      throw new Error('could not choose the web preview')
    await page.waitFor(
      async () => (await previewTitle(page, MIRROR)) === 'Sessions',
      'the stage to show the web preview again',
    )
    await page.waitFor(
      async () => (await treeText(page)).includes('Outdoor Run'),
      'the inspector to follow the web preview again',
    )
  })

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
