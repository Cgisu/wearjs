// Rows in the dev page's preview: a row whose children fit is drawn side by
// side, and the same row in a smaller frame is drawn top to bottom.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { chooseOption, previewTitle } from './lib/inspector.mjs'

// Two rings side by side take 76 + 8 + 76 = 160 px: the content of the large
// round Wear OS frame is 191 px wide and that of the small one 156 px.
const APP = `import { defineApp, WScreen, WRow, WProgressRing } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Layout',
        body: [
          WRow({
            key: 'rings',
            arrange: 'start',
            body: [WProgressRing({ value: 0.25 }), WProgressRing({ value: 0.75 })],
          }),
        ],
      }),
  },
}).start()
`

/** The classes of a row and whether its first two children share a line. */
const rowState = key => `(() => {
  const row = document.querySelector('.wear-watch [data-wear-key=${JSON.stringify(key)}]')
  if (!row) return null
  const [a, b] = [...row.children].map(child => child.getBoundingClientRect())
  return { stacked: row.classList.contains('wear-row-stacked'), sideBySide: !!b && Math.abs(a.top - b.top) < 1 }
})()`

await runSuite('rows in the preview', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  project.edit(() => APP)
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('layout-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  await suite.step('the layout screen renders', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Layout', 'the Layout screen')
    if (!(await chooseOption(page, 'select[aria-label=Skin]', 'Wear OS')))
      throw new Error('no Wear OS skin to choose')
  })

  await suite.step('a row that fits the large round frame is drawn side by side', async () => {
    if (!(await chooseOption(page, 'select[aria-label="Device size"]', 'wearos-large')))
      throw new Error('no wearos-large size to choose')
    await page.waitFor(async () => {
      const state = await page.evaluate(rowState('rings'))
      return state !== null && !state.stacked && state.sideBySide
    }, 'the rings side by side')
  })

  await suite.step('the same row is drawn top to bottom in the small round frame', async () => {
    if (!(await chooseOption(page, 'select[aria-label="Device size"]', 'wearos-small')))
      throw new Error('no wearos-small size to choose')
    await page.waitFor(async () => {
      const state = await page.evaluate(rowState('rings'))
      return state !== null && state.stacked && !state.sideBySide
    }, 'the rings one under the other')
  })

  page.expectNoErrors()
})
