// The dev page with the inspector, against the workouts example.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  buildErrorText,
  chooseOption,
  clickDetailsAction,
  clickPreview,
  clickTab,
  clickTreeRow,
  panelText,
  previewText,
  previewTitle,
  selectedRow,
  tabNames,
  treeText,
} from './lib/inspector.mjs'

await runSuite('dev page and inspector', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  const dev = await startDev(project)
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
    await page.waitFor(
      async () => (await treeText(page)).includes('Outdoor Run'),
      'the tree to list the "Outdoor Run" row',
    )
    const text = await treeText(page)
    for (const part of ['screen', 'metric', 'toggle', 'Show details', 'list']) {
      if (!text.includes(part)) throw new Error(`the tree has no "${part}": ${text}`)
    }
    const tabs = await tabNames(page)
    for (const tab of ['Tree', 'State', 'Navigation', 'Console']) {
      if (!tabs.includes(tab)) throw new Error(`no "${tab}" tab among ${tabs.join(', ')}`)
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

  await suite.step('console output reaches the Console panel and the terminal', async () => {
    const marker = `e2e-log-${Date.now().toString(36)}`
    await clickTab(page, 'Console')
    await page.evaluate(`console.log(${JSON.stringify(marker)}, { a: 1 })`)
    await page.waitFor(
      async () => (await panelText(page)).includes(marker),
      'the log line in the Console panel',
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
    await clickTab(page, 'Tree')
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

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
