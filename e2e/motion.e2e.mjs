// The motion hint in the dev page's preview: a keyed metric with
// `animate: 'value'` fades its new value in after a tap that changes it, and
// draws it at once on the first draw, after a control's change (the toggle
// already shows it) and under reduced motion.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { clickPreview, previewTitle } from './lib/inspector.mjs'

const APP = `import { defineApp, WScreen, WMetric, WButton, WToggle } from '@wearjs/ui'

defineApp({
  state: { laps: 0, counted: false },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Motion',
        body: [
          WMetric({ key: 'laps', label: 'Laps', value: state.laps, animate: 'value' }),
          WButton({ key: 'add', label: 'Add a lap', onTap: () => set({ laps: state.laps + 1 }) }),
          WToggle({
            key: 'counted',
            label: 'Counted',
            value: state.counted,
            onChange: counted => set({ counted, laps: state.laps + 1 }),
          }),
        ],
      }),
  },
}).start()
`

/** The laps shown, whether the value is marked as moving, and the animation the style gives it. */
const laps = page =>
  page.evaluate(`(() => {
    const tile = document.querySelector('.wear-watch [data-wear-key="laps"]')
    const row = tile?.querySelector('.wear-metric-row')
    if (!row) return null
    return {
      value: row.textContent.trim(),
      moved: row.classList.contains('wear-value-moved'),
      animation: getComputedStyle(row).animationName,
    }
  })()`)

await runSuite('the motion hint in the preview', async suite => {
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
      `screenshot: ${await page.screenshot('motion-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const awaitLaps = (value, what) =>
    page.waitFor(async () => {
      const shown = await laps(page)
      return shown !== null && shown.value === value ? shown : null
    }, what)

  await suite.step('the first draw shows the value at once', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Motion', 'the Motion screen')
    const shown = await awaitLaps('0', 'the first render')
    if (shown.moved) throw new Error('the first draw moves the value')
  })

  await suite.step('a tap that changes the value fades the new value in', async () => {
    if (!(await clickPreview(page, '^Add a lap'))) throw new Error('no Add a lap button')
    const shown = await awaitLaps('1', 'the render after the tap')
    if (!shown.moved || shown.animation !== 'wear-value-in')
      throw new Error(`the new value is drawn without motion: ${JSON.stringify(shown)}`)
  })

  await suite.step("the render after a control's change draws the value at once", async () => {
    if (!(await clickPreview(page, '^Counted'))) throw new Error('no Counted toggle')
    const shown = await awaitLaps('2', 'the render after the toggle')
    if (shown.moved) throw new Error('the render after the toggle moves the value')
  })

  await suite.step('under reduced motion the value is drawn at once', async () => {
    await page.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    if (!(await clickPreview(page, '^Add a lap'))) throw new Error('no Add a lap button')
    const shown = await awaitLaps('3', 'the render after the tap')
    if (shown.animation !== 'none')
      throw new Error(`the value moves under reduced motion: ${JSON.stringify(shown)}`)
  })

  page.expectNoErrors()
})
