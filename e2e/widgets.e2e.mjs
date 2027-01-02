// The widgets of an app in the dev page: drawn under the watch from the
// declaration, redrawn after `publish`, and opened with a click. The workouts
// example is edited in the copy: its detail screen declares `open`, and its
// home screen gets a button that publishes.
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { createProject, openOnDetail, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { clickPreview, previewTitle } from './lib/inspector.mjs'

const WIDGETS = `import { defineWidgets } from '@wearjs/plugin-widgets'

export const widgets = defineWidgets({
  water: {
    name: 'Water',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
    tile: true,
  },
  swim: {
    name: 'Next swim',
    template: 'value',
    values: { laps: 20 },
    show: { text: '{laps}', unit: 'laps', label: 'Pool' },
    tint: '#FFB340',
    open: { route: 'detail', params: { workout: 'swim' } },
  },
  tea: {
    name: 'Tea',
    template: 'countdown',
    values: { endsAt: 0 },
    show: { endsAt: 'endsAt', done: 'Ready', icon: 'timer' },
    tile: true,
  },
})
`

const withWidgets = source =>
  openOnDetail(source)
    .replace(
      "import { Haptics } from '@wearjs/plugin-haptics'\n",
      `import { Haptics } from '@wearjs/plugin-haptics'
import { widgets } from './widgets.js'

const publish = async () => {
  await widgets.water.publish({ cups: 4, goal: 8 })
  await widgets.tea.publish({ endsAt: Date.now() + 4000 })
}
`,
    )
    .replace(
      '            WToggle({',
      "            WButton({ label: 'Publish', onTap: () => { publish() } }),\n            WToggle({",
    )

/** The texts of a widget under the watch, without its name: one for each shape it is drawn in. */
const shapes = (page, id) =>
  page.evaluate(
    `[...document.querySelectorAll('[data-wear-widget="${id}"] .wear-widget-shapes > span')].map(e => e.className.replace('wear-widget-', '') + ': ' + [...e.querySelectorAll('span')].filter(s => s.children.length === 0 && s.textContent).map(s => s.textContent).join(' '))`,
  )

const waitShapes = (page, id, expected) => {
  let seen
  return page
    .waitFor(async () => {
      seen = JSON.stringify(await shapes(page, id))
      return seen === JSON.stringify(expected)
    }, `the shapes of ${id}`)
    .catch(error => {
      throw new Error(`${error.message}; shapes: ${seen}`)
    })
}

await runSuite('the widgets in the dev page', async suite => {
  const project = createProject({ links: { 'plugin-widgets': 'packages/plugins/widgets' } })
  suite.cleanup(() => project.remove())
  fs.writeFileSync(path.join(project.dir, 'app/widgets.js'), WIDGETS)
  project.edit(withWidgets)
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('widgets-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )
  const chooseSkin = value =>
    page.evaluate(
      `(() => { const s = [...document.querySelectorAll('.wear-stage-tools select')].find(s => [...s.options].some(o => o.value === '${value}')); s.value = '${value}'; s.dispatchEvent(new Event('change')) })()`,
    )

  await suite.step('each declared widget is drawn with its declared values', async () => {
    await waitShapes(page, 'water', ['round: 0 of 8', 'card: Water 0 of 8'])
    await waitShapes(page, 'swim', ['round: 20', 'card: Pool 20 laps'])
    await waitShapes(page, 'tea', ['round: Ready', 'card: Tea Ready'])
  })

  await suite.step('a running countdown keeps its button, which a click may be on', async () => {
    await clickPreview(page, '^Publish$')
    await page.evaluate(`window.teaButton = document.querySelector('[data-wear-widget="tea"]')`)
    await waitShapes(page, 'tea', ['round: 0:02', 'card: Tea 0:02'])
    if (!(await page.evaluate('window.teaButton.isConnected')))
      throw new Error('the countdown replaced its button')
    await waitShapes(page, 'tea', ['round: Ready', 'card: Tea Ready'])
  })

  await suite.step('publish draws the new values, and a countdown runs to its end', async () => {
    await clickPreview(page, '^Publish$')
    await waitShapes(page, 'water', ['round: 4 of 8', 'card: Water 4 of 8'])
    await waitShapes(page, 'tea', ['round: 0:02', 'card: Tea 0:02'])
    await page.screenshot('widgets-watchos')
    await waitShapes(page, 'tea', ['round: Ready', 'card: Tea Ready'])
  })

  await suite.step('the Wear OS skin draws a tile for the widgets that have one', async () => {
    await chooseSkin('wearos')
    await waitShapes(page, 'water', ['round: 4 of 8', 'tile: Water 4 of 8'])
    await waitShapes(page, 'swim', ['round: 20'])
    await page.screenshot('widgets-wearos')
  })

  await suite.step('a click opens the screen of the widget', async () => {
    await page.evaluate(`document.querySelector('[data-wear-widget="swim"]').click()`)
    await page.waitFor(
      async () => (await previewTitle(page)) === 'Pool Swim',
      'the preview to show the swim',
    )
  })

  await suite.step('the page reported no errors', () => page.expectNoErrors())
})
