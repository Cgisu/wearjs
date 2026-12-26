// The dev page with the inspector, against the workouts example.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  activityLines,
  buildErrorText,
  chooseOption,
  clickByText,
  clickDetailsAction,
  clickPreview,
  clickTab,
  clickToolbar,
  clickTreeRow,
  emulateScheme,
  panelText,
  pressKey,
  previewText,
  previewTitle,
  schemes,
  selectedRow,
  showActivity,
  showScreen,
  tabNames,
  treeText,
  typeText,
} from './lib/inspector.mjs'

await runSuite('dev page and inspector', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  // A stand-in editor named `code`, so the position is passed as `--goto file:line:column`;
  // it records the arguments it receives.
  const editorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-editor-'))
  suite.cleanup(() => fs.rmSync(editorDir, { recursive: true, force: true }))
  const recorded = path.join(editorDir, 'opened.txt')
  const editor = path.join(editorDir, 'code')
  fs.writeFileSync(editor, `#!/bin/sh\nprintf '%s\\n' "$@" > '${recorded}'\n`, { mode: 0o755 })
  const opened = () => (fs.existsSync(recorded) ? fs.readFileSync(recorded, 'utf8') : '')
  const dev = await startDev(project, ['--editor', JSON.stringify(editor)])
  suite.cleanup(() => dev.stop())
  suite.cleanup(() => project.restore())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('dev-page-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const title = () => previewTitle(page)
  const waitTitle = (expected, description = `the preview to show the "${expected}" screen`) =>
    page.waitFor(async () => (await title()) === expected, description)

  // A change of the source is followed, in order, by the server's rebuild, a
  // reload of the page and the first render of the new bundle. Each is awaited
  // as its own event, with its own bound, so the step after it starts from the
  // new render.
  const rebuilds = () => (dev.output.match(/rebuilt in \d+ ms/g) ?? []).length
  const LOADED = { timeout: 60000 }
  async function changeAndRender(change, renderIncludes) {
    const before = rebuilds()
    await page.evaluate('window.__e2eBeforeChange = true')
    change()
    await page.waitFor(() => rebuilds() > before, 'wear dev to rebuild after the change', LOADED)
    await page.waitForExpression(
      'window.__e2eBeforeChange !== true',
      'the page to reload with the new bundle',
      LOADED,
    )
    await page.waitForExpression(
      `(globalThis.__WEAR_DEVTOOLS__?.buffered() ?? []).some(e => e.type === 'render' && JSON.stringify(e.payload).includes(${JSON.stringify(renderIncludes)}))`,
      'the first render of the new bundle',
      LOADED,
    )
  }

  await suite.step('the app renders in the preview', async () => {
    await waitTitle('Workouts')
    const text = await previewText(page)
    for (const label of ['Done', 'Goal', 'Show details', 'Outdoor Run', 'Pool Swim', 'Yoga']) {
      if (!text.toLowerCase().includes(label.toLowerCase()))
        throw new Error(`the preview does not show "${label}": ${text}`)
    }
    await page.waitFor(
      async () =>
        (await page.evaluate("document.querySelector('.wear-status')?.textContent")) ===
        'connected',
      'the status label to read "connected"',
    )
  })

  await suite.step('the inspector mounts and its tree shows the render', async () => {
    await showScreen(page)
    await page.waitFor(
      async () => (await treeText(page)).includes('Outdoor Run'),
      'the tree to list the "Outdoor Run" row',
    )
    const text = await treeText(page)
    for (const part of ['screen', 'metric', 'toggle', 'Show details', 'list']) {
      if (!text.includes(part)) throw new Error(`the tree has no "${part}": ${text}`)
    }
    const tabs = await tabNames(page)
    for (const tab of ['Activity', 'Screen', 'State', 'Navigation', 'Simulate', 'Performance']) {
      if (!tabs.some(name => name.startsWith(tab)))
        throw new Error(`no "${tab}" tab among ${tabs.join(', ')}`)
    }
  })

  await suite.step('selecting a tree node outlines it in the preview', async () => {
    if (!(await clickTreeRow(page, 'Show details')))
      throw new Error('no tree row for "Show details"')
    const path = await page.waitForExpression(
      "document.querySelector('.wear-watch .wear-highlight')?.getAttribute('data-wear-path')",
      'an outline on a node in the preview',
    )
    if (path !== 'body.2') throw new Error(`the outlined node is ${path}, not the toggle (body.2)`)
    const details = await page.evaluate("document.querySelector('.details-pane')?.innerText ?? ''")
    if (!/toggle/.test(details) || !/onChange/.test(details))
      throw new Error(`the details pane does not describe the toggle: ${details.slice(0, 120)}`)
  })

  await suite.step('Inspect picks a node in the preview without activating it', async () => {
    const pressed = () =>
      page.evaluate(
        "[...document.querySelectorAll('.wear-toolbar button')].find(b => b.textContent.trim() === 'Inspect')?.getAttribute('aria-pressed')",
      )
    if ((await pressed()) !== 'false') throw new Error('Inspect starts pressed')
    // A pick shows the Screen tab, whichever was open.
    await showActivity(page)
    await page.evaluate(
      "[...document.querySelectorAll('.wear-toolbar button')].find(b => b.textContent.trim() === 'Inspect').click()",
    )
    if ((await pressed()) !== 'true') throw new Error('Inspect did not turn on')
    if (!(await clickPreview(page, '^Pool Swim')))
      throw new Error('no "Pool Swim" row in the preview')
    await page.waitFor(
      async () => (await selectedRow(page)).includes('Pool Swim'),
      'the "Pool Swim" row to be selected in the tree',
    )
    if ((await title()) !== 'Workouts')
      throw new Error(`picking activated the row; the screen is "${await title()}"`)
    await page.waitFor(
      async () => (await pressed()) === 'false',
      'Inspect to turn off after one pick',
    )
  })

  await suite.step('a tap in the preview navigates and the tree follows', async () => {
    if (!(await clickPreview(page, '^Outdoor Run')))
      throw new Error('no "Outdoor Run" row in the preview')
    await waitTitle('Outdoor Run')
    await page.waitFor(
      async () => /button\s*Finish/.test(await treeText(page)),
      'the tree to list the Finish button of the detail screen',
    )
    // The back button's own rule outranks the frame's rule for buttons.
    const backStyle = `(() => {
      const back = document.querySelector('.wear-device .wear-back')
      if (!back) return ''
      const style = getComputedStyle(back)
      return style.textAlign + ' ' + style.fontSize
    })()`
    await page.waitFor(
      async () => (await page.evaluate(backStyle)) === 'center 20px',
      'the back button to draw its chevron centred at 20px',
    )
  })

  await suite.step(
    'the action control in the details pane dispatches and the app reacts',
    async () => {
      if (!(await clickTreeRow(page, 'Finish'))) throw new Error('no tree row for "Finish"')
      await page.waitFor(() => clickDetailsAction(page, 'Tap'), 'a Tap control in the details pane')
      await waitTitle('Workouts', 'the app to go back to Workouts after the Finish action')
      await page.waitFor(
        async () => /Done\s*1\s*workouts/i.test(await previewText(page)),
        'the Done metric to count the finished workout',
      )
    },
  )

  await suite.step('console output reaches the Activity panel and the terminal', async () => {
    const marker = `e2e-log-${Date.now().toString(36)}`
    await showActivity(page, 'Logs')
    await page.evaluate(`console.log(${JSON.stringify(marker)}, { a: 1 })`)
    await page.waitFor(
      async () => (await panelText(page)).includes(marker),
      'the log line in the Activity panel',
    )
    await dev.waitForOutput(
      `\\[app\\] ${marker}`,
      'the log line in the terminal output of wear dev',
    )
  })

  await suite.step('the State panel shows the app state and a command changes it', async () => {
    await clickTab(page, 'State')
    await page.waitFor(
      async () =>
        /App state/.test(await panelText(page)) &&
        /details\s*(changed\s*)?true/.test(await panelText(page)),
      'the State panel to show details = true',
    )
    const before = await previewText(page)
    if (!before.includes('5 km'))
      throw new Error(`precondition: the rows show their detail text: ${before}`)
    await page.evaluate(
      "window.__WEAR_DEVTOOLS__.send({ type: 'setState', partial: { details: false } })",
    )
    await page.waitFor(
      async () => !(await previewText(page)).includes('5 km'),
      'the preview to drop the row details',
    )
    await page.waitFor(
      async () => /details\s*(changed\s*)?false/.test(await panelText(page)),
      'the State panel to show details = false',
    )
    await clickTab(page, 'Screen')
  })

  await suite.step('the State panel shows a named store, and a patch of it renders', async () => {
    await clickTab(page, 'State')
    await page.waitFor(
      () => clickByText(page, '.scopes .wd-chip', '^log$'),
      'the log store among the state scopes',
    )
    await page.waitFor(
      async () => /Current state of log/.test(await panelText(page)),
      'the State panel to show the state of the log store',
    )
    const changes = () =>
      page.evaluate("document.querySelectorAll('.timeline-pane .timeline li').length")
    const before = await changes()
    // What the store holds now, from the last change the tools saw, to put back.
    const done = await page.evaluate(
      "JSON.stringify(window.__WEAR_DEVTOOLS__.buffered().filter(e => e.type === 'state' && e.store === 'log').pop()?.state.done ?? [])",
    )
    // The command the panel sends for an edit of a store.
    const patch = list =>
      page.evaluate(
        `window.__WEAR_DEVTOOLS__.send({ type: 'patchStore', store: 'log', partial: { done: ${list} } })`,
      )
    await patch(JSON.stringify(['run', 'swim', 'yoga', 'run', 'swim', 'yoga', 'run']))
    await page.waitFor(
      async () => /\b7\s*workouts\b/.test(await previewText(page)),
      'the preview to count the 7 patched workouts',
    )
    await page.waitFor(
      async () => (await changes()) === before + 1,
      'the timeline of the log store to list the patch',
    )
    const latest = await page.evaluate(
      "document.querySelector('.timeline-pane .timeline li .keys')?.textContent ?? ''",
    )
    if (latest.trim() !== 'done') throw new Error(`the latest change names "${latest}", not done`)
    await patch(done)
    const count = JSON.parse(done).length
    await page.waitFor(
      async () => new RegExp(`\\b${count}\\s*workouts\\b`).test(await previewText(page)),
      `the preview to count ${count} workouts again`,
    )
    await clickTab(page, 'Screen')
  })

  await suite.step('an empty panel says what appears there and the next step', async () => {
    await showActivity(page)
    if (!(await clickByText(page, '.wd-panel button', '^Clear$')))
      throw new Error('no Clear button in the Activity panel')
    await page.waitFor(
      async () =>
        /Everything the app does appears here.*Tap something in the app/.test(
          await panelText(page),
        ),
      'the empty state of the Activity panel',
    )
    await clickTab(page, 'Screen')
  })

  await suite.step('skin and size selection apply and persist', async () => {
    const frame = () =>
      page.evaluate(
        "(() => { const d = document.querySelector('.wear-watch .wear-device'); return d ? d.className + ' ' + d.style.width : '' })()",
      )
    if (!(await chooseOption(page, 'select[aria-label=Skin]', 'Wear OS')))
      throw new Error('no Wear OS option')
    await page.waitFor(
      async () => /wear-skin-wearos/.test(await frame()),
      'the frame to use the Wear OS skin',
    )
    if (!(await chooseOption(page, 'select[aria-label="Device size"]', 'wearos-small')))
      throw new Error('no wearos-small option')
    await page.waitFor(
      async () => /wear-shape-round.*192px/.test(await frame()),
      'the frame to become the small round size (192px)',
    )
    await page.reload()
    await page.waitFor(
      async () => /wear-skin-wearos.*192px/.test(await frame()),
      'the choice to survive a reload',
    )
    await chooseOption(page, 'select[aria-label=Skin]', 'watchOS')
    await chooseOption(page, 'select[aria-label="Device size"]', 'watchos-45')
    await page.waitFor(
      async () => /wear-skin-watchos.*198px/.test(await frame()),
      'the frame to return to watchOS at 198px',
    )
  })

  await suite.step('the page and the inspector follow the system colour scheme', async () => {
    await emulateScheme(page, 'light')
    await page.waitFor(
      async () => (await schemes(page)) === 'light:normal/light:normal',
      'the page and the inspector to turn light',
    )
    await emulateScheme(page, 'dark')
    await page.waitFor(
      async () => (await schemes(page)) === 'dark:normal/dark:normal',
      'the page and the inspector to turn dark',
    )
    await emulateScheme(page, '')
  })

  await suite.step('Compare shows both skins side by side and remembers the choice', async () => {
    const frames = () =>
      page.evaluate(`[...document.querySelectorAll('.wear-stage .wear-watch:not([hidden])')].map(w => {
        const d = w.querySelector('.wear-device')
        return (d.className.match(/wear-skin-\\w+/) || [''])[0] + ' ' + d.style.width + ' ' + (w.querySelector('.wear-title')?.textContent ?? '')
      }).join(' | ')`)
    const pressed = () =>
      page.evaluate(
        "[...document.querySelectorAll('.wear-toolbar button')].find(b => b.textContent.trim() === 'Compare')?.getAttribute('aria-pressed')",
      )
    if ((await pressed()) !== 'false') throw new Error('Compare starts pressed')
    if (!(await clickToolbar(page, 'Compare'))) throw new Error('no Compare button')
    // The Wear OS frame keeps the size last chosen for Wear OS (wearos-small, above).
    await page.waitFor(
      async () =>
        (await frames()) === 'wear-skin-watchos 198px Workouts | wear-skin-wearos 192px Workouts',
      'the watchOS and Wear OS frames to show the same screen',
    )
    if ((await pressed()) !== 'true') throw new Error('Compare is not shown as pressed')
    if (!(await page.evaluate("document.querySelector('select[aria-label=Skin]').hidden")))
      throw new Error('the skin selector is shown while both skins are')
    if (!(await chooseOption(page, 'select[aria-label="Device size"]', 'wearos-large')))
      throw new Error('no wearos-large option')
    await page.waitFor(
      async () => /watchos 198px .*wearos 227px/.test(await frames()),
      'the size to apply to the Wear OS frame only',
    )
    // The inspector reconnects on its own timer after the reload above.
    await page.waitFor(() => clickTreeRow(page, 'Show details'), 'a tree row for "Show details"')
    await page.waitFor(
      async () =>
        (await page.evaluate(
          "[...document.querySelectorAll('.wear-stage .wear-highlight')].map(e => e.getAttribute('data-wear-path')).join(',')",
        )) === 'body.2,body.2',
      'the selected node to be outlined in both frames',
    )
    await clickToolbar(page, 'Inspect')
    if (!(await clickPreview(page, '^Yoga', '.wear-watch-twin')))
      throw new Error('no "Yoga" row in the Wear OS frame')
    await page.waitFor(
      async () => (await selectedRow(page)).includes('Yoga'),
      'a pick in the Wear OS frame to select the row in the tree',
    )
    if ((await page.evaluate("localStorage.getItem('wear-devtools:preview.compare')")) !== 'on')
      throw new Error("the choice is not in the inspector's storage")
    await page.reload()
    await page.waitFor(
      async () => /watchos 198px Workouts \| wear-skin-wearos 227px Workouts/.test(await frames()),
      'both frames, with their sizes, after a reload',
    )
    await clickToolbar(page, 'Compare')
    await page.waitFor(
      async () => (await frames()) === 'wear-skin-watchos 198px Workouts',
      'one frame after Compare is turned off',
    )
    await chooseOption(page, 'select[aria-label="Device size"]', 'watchos-45')
  })

  await suite.step('editing a source file reloads the page', async () => {
    await page.evaluate('window.__e2e_loaded = true')
    project.edit(source => source.replace("title: 'Workouts'", "title: 'Sessions'"))
    await waitTitle('Sessions', 'the page to reload with the edited title')
    if ((await page.evaluate('window.__e2e_loaded')) === true)
      throw new Error('the title changed without a page reload')
    await page.waitFor(
      async () => (await treeText(page)).includes('Sessions'),
      'the inspector to reconnect and show the new title',
    )
  })

  await suite.step('a syntax error shows the overlay while the previous screen stays', async () => {
    project.edit(source => source.replace('const app = defineApp({', 'const app = defineApp({ ]]'))
    const text = await page.waitFor(() => buildErrorText(page), 'the build-error overlay')
    if (!/error/i.test(text) || !text.includes('app.js'))
      throw new Error(`the overlay does not describe the error: ${text.slice(0, 200)}`)
    if ((await title()) !== 'Sessions')
      throw new Error(`the previous screen was replaced by "${await title()}"`)
    await page.waitFor(
      async () =>
        (await page.evaluate("document.querySelector('.wear-status')?.textContent")) ===
        'build failed',
      'the status label to read "build failed"',
    )
    await dev.waitForOutput('build failed', 'the build failure in the terminal output of wear dev')
  })

  await suite.step('fixing the error recovers', async () => {
    project.restore()
    await waitTitle('Workouts', 'the page to recover with the original title')
    await page.waitFor(async () => !(await buildErrorText(page)), 'the overlay to be hidden')
    await page.waitFor(
      async () => (await treeText(page)).includes('Outdoor Run'),
      'the inspector to show the recovered render',
    )
  })

  await suite.step(
    'an error thrown by a handler shows its source file and line, and a click opens the editor',
    async () => {
      project.edit(source =>
        source.replace(
          '            WToggle({',
          `            WButton({ label: 'Explode', onTap: () => { throw new Error('e2e-boom') } }),
            WButton({ label: 'Escape', onTap: () => { setTimeout(() => { throw new Error('e2e-uncaught') }, 0) } }),
            WToggle({`,
        ),
      )
      await waitTitle('Workouts', 'the page to reload with the edited app')
      await page.waitFor(
        async () => /Explode/.test(await previewText(page)),
        'the preview to show the added button',
      )
      const lines = fs.readFileSync(project.appFile, 'utf8').split('\n')
      const boomLine = lines.findIndex(line => line.includes('e2e-boom')) + 1
      await showActivity(page, 'Logs')
      if (!(await clickPreview(page, '^Explode'))) throw new Error('no "Explode" button')
      const place = new RegExp(`app/app\\.js:${boomLine}:\\d+`)
      await page.waitFor(async () => {
        const text = await panelText(page)
        return text.includes('e2e-boom') && place.test(text)
      }, `the Activity panel to show the error with app/app.js:${boomLine}`)
      const shown = (await panelText(page)).match(place)?.[0]
      if (/__wear/.test(await panelText(page)))
        throw new Error('the Activity panel shows a position of the served bundle')
      await dev.waitForOutput(
        `\\[app:error\\] .*e2e-boom \\(app/app\\.js:${boomLine}:\\d+\\)`,
        `the terminal line for the error with app/app.js:${boomLine}`,
      )
      if (!(await clickByText(page, '.wd-panel button.frame', `app/app\\.js:${boomLine}`)))
        throw new Error(`no frame button for ${shown}`)
      await page.waitFor(
        () => new RegExp(`--goto\\n.*/app/app\\.js:${boomLine}:\\d+\\n`).test(opened()),
        `the editor to be started at app/app.js:${boomLine}; it recorded: ${JSON.stringify(opened())}`,
      )
      if (!opened().includes(fs.realpathSync(project.dir)))
        throw new Error(`the editor was not given the file inside the project: ${opened()}`)
    },
  )

  await suite.step(
    'an uncaught error shows a banner with a frame that opens the editor',
    async () => {
      const lines = fs.readFileSync(project.appFile, 'utf8').split('\n')
      const line = lines.findIndex(text => text.includes('e2e-uncaught')) + 1
      if (!(await clickPreview(page, '^Escape'))) throw new Error('no "Escape" button')
      const banner = await page.waitFor(
        () =>
          page.evaluate(
            `(() => { const b = document.querySelector('.wear-runtime-error'); return b && !b.hidden && b.textContent.includes('e2e-uncaught') && !b.querySelector('.wear-runtime-error-frame').hidden ? b.textContent : '' })()`,
          ),
        'the runtime error banner with its source frame',
      )
      if (!new RegExp(`app/app\\.js:${line}:\\d+`).test(banner))
        throw new Error(`the banner has no frame for app/app.js:${line}: ${banner}`)
      await dev.waitForOutput(
        `\\[app:error\\] Uncaught Error: e2e-uncaught \\(app/app\\.js:${line}:\\d+\\)`,
        'the terminal line for the uncaught error with its source frame',
      )
      // One launch per half second: retry the click until the editor has the new place.
      await page.waitFor(async () => {
        await page.evaluate("document.querySelector('.wear-runtime-error-frame')?.click()")
        return new RegExp(`app/app\\.js:${line}:\\d+\\n`).test(opened())
      }, `the banner frame to open the editor at app/app.js:${line}`)
      await page.evaluate("document.querySelector('.wear-runtime-error-close').click()")
      await page.waitFor(
        async () => page.evaluate("document.querySelector('.wear-runtime-error').hidden"),
        'the banner to close',
      )
      const seen = page.takeErrors()
      if (!seen.some(error => error.text.includes('e2e-uncaught')))
        throw new Error(
          `the uncaught error did not reach the page's error log: ${JSON.stringify(seen)}`,
        )
      project.restore()
      await waitTitle('Workouts', 'the page to reload with the original app')
      await page.waitFor(
        async () => !/Explode/.test(await previewText(page)),
        'the added buttons to be gone after the reload',
      )
      page.takeErrors()
    },
  )

  await suite.step(
    'the tree filter narrows the outline and a control without a label is marked',
    async () => {
      await changeAndRender(
        () =>
          project.edit(source =>
            source
              .replace('  WButton,\n} from', '  WButton,\n  WSlider,\n} from')
              .replace(
                '            WToggle({',
                '            WSlider({ value: 0.5, onChange: () => undefined }),\n            WToggle({',
              ),
          ),
        '"type":"slider"',
      )
      await clickTab(page, 'Screen')
      await page.waitFor(
        async () => /slider/.test(await treeText(page)),
        'the tree to list the added slider',
      )
      const mark = await page.evaluate(
        "[...document.querySelectorAll('[role=treeitem]')].find(r => r.textContent.includes('slider'))?.querySelector('.mark')?.title ?? ''",
      )
      if (!/^1 warning: No label: VoiceOver and TalkBack/.test(mark))
        throw new Error(`the slider row has no warning mark with a tooltip: "${mark}"`)
      const row = await page.evaluate(
        "[...document.querySelectorAll('[role=treeitem]')].find(r => r.textContent.includes('slider')).textContent",
      )
      if (!row.includes('1 warning: No label'))
        throw new Error(`the warning is not in the row's text for assistive technology: ${row}`)
      // `/` focuses the filter while focus is in the panel.
      await page.evaluate("document.querySelector('[role=tree]').focus()")
      await pressKey(page, '/')
      if (
        !(await page.evaluate(
          'document.activeElement === document.querySelector(\'input[aria-label^="Filter nodes"]\')',
        ))
      )
        throw new Error('/ did not focus the filter')
      await typeText(page, 'slider')
      await page.waitFor(async () => {
        const text = await treeText(page)
        return text.startsWith('screen') && /slider/.test(text) && !/toggle|metric/.test(text)
      }, 'the tree to show only the slider and its screen')
      if (!/1 of \d+ nodes match/.test(await panelText(page)))
        throw new Error(`no match count: ${await panelText(page)}`)
      await pressKey(page, 'ArrowDown')
      await page.waitFor(
        async () => /Accessibility: No label/.test(await panelText(page)),
        'the details pane to give the reason',
      )
      await page.evaluate('document.querySelector(\'input[aria-label^="Filter nodes"]\').focus()')
      await pressKey(page, 'Escape')
      await page.waitFor(
        async () => /toggle/.test(await treeText(page)),
        'Escape to clear the filter',
      )
      if (!(await clickByText(page, '.wd-panel button', '^▲\\s*1 warning$')))
        throw new Error('no warnings toggle')
      await page.waitFor(async () => {
        const text = await treeText(page)
        return /slider/.test(text) && !/toggle/.test(text)
      }, 'the warnings toggle to keep only the marked node')
      await clickByText(page, '.wd-panel button', '1 warning')
      await changeAndRender(() => project.restore(), '"type":"toggle"')
      await page.waitFor(
        async () => !/slider/.test(await treeText(page)),
        'the slider to be gone after the reload',
      )
    },
  )

  await suite.step('a sensor preset runs from the Simulate tab and its events arrive', async () => {
    // The workouts example does not use Health, so nothing in the preview
    // reacts; the events still reach the Activity list.
    const button = label => `document.querySelector('.wd-panel button[aria-label="${label}"]')`
    /** The previews of the Health samples in the Activity list, newest first. */
    const healthSamples = async () => {
      await showActivity(page, 'Events')
      const lines = await activityLines(page, 'event')
      await clickTab(page, 'Simulate')
      return lines.filter(line => line.startsWith('Health.sample |'))
    }
    await clickTab(page, 'Simulate')
    await page.waitForExpression(
      `!!${button('Run Heart rate ramp')}`,
      'the Simulate tab to offer the heart rate ramp',
    )
    // The example leaves capabilities.health off; the dev build declares it in its hello.
    await page.waitForExpression(
      `[...document.querySelectorAll('.wd-panel .preset-plugin')].some(h => /Health\\s*Capability off/.test(h.textContent))`,
      'the Health presets to be marked "Capability off"',
    )
    const before = (await healthSamples()).length
    await page.evaluate(`${button('Run Heart rate ramp')}.click()`)
    await page.waitFor(
      async () => (await healthSamples()).length >= before + 3,
      'three Health sample events in the Activity list',
    )
    const progress = await page.waitFor(
      () =>
        page.evaluate(
          `(() => { const t = document.querySelector('.wd-panel .preset-count')?.textContent.trim() ?? ''; return /^Sample ([3-9]|[12]\\d|3[01]) of 31$/.test(t) ? t : '' })()`,
        ),
      'the progress to read "Sample 3 of 31" or later',
    )
    const samples = await healthSamples()
    if (!/\bvalue: 70\b/.test(samples[samples.length - 1]))
      throw new Error(`the first sample is not 70 bpm: ${samples[samples.length - 1]}`)
    await page.evaluate(`${button('Stop Heart rate ramp')}.click()`)
    const status = await page.waitFor(
      () =>
        page.evaluate(
          `(() => { const t = document.querySelector('.wd-panel .presets [role=status]')?.textContent ?? ''; return /stopped after \\d+ of 31/.test(t) ? t : '' })()`,
        ),
      'the panel to announce that the ramp stopped',
    )
    if (!(await page.evaluate(`!!${button('Run Heart rate ramp')}`)))
      throw new Error('the Run button did not come back after Stop')
    const stoppedAt = Number(/stopped after (\d+)/.exec(status)[1])
    const count = (await healthSamples()).length - before
    if (count !== stoppedAt)
      throw new Error(`${count} events arrived for ${stoppedAt} sent (progress was "${progress}")`)
    // Edit opens "Custom event" with the preset's first event and moves focus to its data.
    await page.evaluate(`${button('Edit Heart rate sample as a custom event')}.click()`)
    await page.waitForExpression(
      `document.querySelector('.wd-panel details.custom')?.open && document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value.includes('"value":72')`,
      'the custom event form to open with the focus on the data of the heart rate sample',
    )
  })

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
