// Pickers in the dev page's preview: one choice sends one action. In each
// skin a field opens the picker on a surface, whose confirm button sends the
// value the wheel rests on, one action for each picker of a group that
// changed; the close button of the watchOS skin and Escape close the surface
// without an action.
import { launchBrowser } from './lib/browser.mjs'
import { sleep } from './lib/env.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { chooseOption, previewTitle } from './lib/inspector.mjs'

// Every handler counts the actions it receives; the first line shows the
// count and the values the app holds. The handlers read the count with
// `getState()`: a group's confirm can send two actions to the handlers of one
// render, whose `state` is the same.
const APP = `import { defineApp, WScreen, WPicker, WPickerGroup, WText } from '@wearjs/ui'

const sports = [
  { id: 'run', label: 'Run' },
  { id: 'swim', label: 'Swim' },
  { id: 'row', label: 'Row' },
]

defineApp({
  state: { sport: 'run', minutes: 5, h: 1, m: 30, actions: 0 },
  screens: {
    home: ({ state, set, getState }) =>
      WScreen({
        title: 'Pickers',
        body: [
          WText(state.actions + ' ' + state.sport + ' ' + state.minutes + ' ' + state.h + ':' + state.m, {
            key: 'status',
          }),
          WPicker({
            key: 'sport',
            label: 'Sport',
            options: sports,
            value: state.sport,
            onChange: sport => set({ sport, actions: getState().actions + 1 }),
          }),
          WPicker({
            key: 'minutes',
            label: 'Minutes',
            min: 0,
            max: 59,
            minDigits: 2,
            wrap: true,
            value: state.minutes,
            onChange: minutes => set({ minutes, actions: getState().actions + 1 }),
          }),
          WPickerGroup({
            key: 'time',
            label: 'Duration',
            separator: ':',
            body: [
              WPicker({
                key: 'h',
                label: 'Hours',
                min: 0,
                max: 23,
                value: state.h,
                onChange: h => set({ h, actions: getState().actions + 1 }),
              }),
              WPicker({
                key: 'm',
                label: 'Minutes',
                min: 0,
                max: 59,
                minDigits: 2,
                value: state.m,
                onChange: m => set({ m, actions: getState().actions + 1 }),
              }),
            ],
          }),
        ],
      }),
  },
}).start()
`

/** How long a step waits to see that no further action arrives. */
const SETTLE_MS = 900

const status = page =>
  page.evaluate(
    `document.querySelector('.wear-watch [data-wear-key="status"]')?.textContent ?? null`,
  )

/** Dispatches keys on an element of the preview, one after another without a pause. */
const press = (page, selector, keys, index = 0) =>
  page.evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]
    if (!el) return false
    el.focus()
    for (const key of ${JSON.stringify(keys)}) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    }
    return true
  })()`)

const click = (page, selector) =>
  page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return false
    el.click()
    return true
  })()`)

const surfaceShown = page => page.evaluate(`!!document.querySelector('.wear-watch .wear-surface')`)

await runSuite('pickers in the preview', async suite => {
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
      `screenshot: ${await page.screenshot('picker-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const awaitStatus = (text, what) => page.waitFor(async () => (await status(page)) === text, what)

  /** Waits a moment and checks the count has not moved on. */
  const staysAt = async (text, what) => {
    await sleep(SETTLE_MS)
    const now = await status(page)
    if (now !== text) throw new Error(`${what}: expected "${text}", got "${now}"`)
  }

  await suite.step('the screen renders in the watchOS skin', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Pickers', 'the Pickers screen')
    if (!(await chooseOption(page, 'select[aria-label=Skin]', 'watchOS')))
      throw new Error('no watchOS skin to choose')
    await page.waitFor(
      () =>
        page.evaluate(`document.querySelectorAll('.wear-watch .wear-picker-field').length === 3`),
      'three fields',
    )
    await awaitStatus('0 run 5 1:30', 'the first render')
  })

  await suite.step(
    'a field opens the picker, and confirm sends one action with the value the wheel rests on',
    async () => {
      if (!(await click(page, '.wear-watch [data-wear-key="minutes"]'))) throw new Error('no field')
      await page.waitFor(() => surfaceShown(page), 'the surface')
      const wheel = '.wear-watch .wear-surface .wear-wheel'
      await press(page, wheel, ['ArrowDown', 'ArrowDown', 'ArrowDown'])
      const shown = await page.evaluate(
        `document.querySelector(${JSON.stringify(`${wheel} .wear-wheel-current`)}).textContent`,
      )
      if (shown !== '08') throw new Error(`the wheel shows "${shown}", not 08`)
      await staysAt('0 run 5 1:30', 'no action before confirm')
      await click(page, '.wear-watch .wear-surface-confirm')
      await awaitStatus('1 run 8 1:30', 'one action with 8')
      if (await surfaceShown(page)) throw new Error('the surface stays open after confirm')
      await staysAt('1 run 8 1:30', 'no second action')
    },
  )

  await suite.step('the mouse wheel moves a wheel one value', async () => {
    await click(page, '.wear-watch [data-wear-key="sport"]')
    await page.waitFor(() => surfaceShown(page), 'the surface')
    const moved = await page.evaluate(`(() => {
      const el = document.querySelector('.wear-watch .wear-surface .wear-wheel')
      if (!el) return false
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }))
      return true
    })()`)
    if (!moved) throw new Error('no sport wheel')
    await click(page, '.wear-watch .wear-surface-confirm')
    await awaitStatus('2 swim 8 1:30', 'one action with swim')
    await staysAt('2 swim 8 1:30', 'no second action')
  })

  await suite.step('a wheel turned back to the value the app holds sends nothing', async () => {
    await click(page, '.wear-watch [data-wear-key="sport"]')
    await page.waitFor(() => surfaceShown(page), 'the surface')
    await press(page, '.wear-watch .wear-surface .wear-wheel', ['ArrowDown', 'ArrowUp'])
    await click(page, '.wear-watch .wear-surface-confirm')
    await staysAt('2 swim 8 1:30', 'no action')
  })

  await suite.step(
    'confirm on the surface of a group sends one action, for the picker that changed',
    async () => {
      if (!(await click(page, '.wear-watch [data-wear-key="time"]')))
        throw new Error('no group field')
      await page.waitFor(
        () =>
          page.evaluate(
            `document.querySelectorAll('.wear-watch .wear-surface .wear-wheel').length === 2`,
          ),
        'the surface of the group',
      )
      await press(page, '.wear-watch .wear-surface .wear-wheel', ['ArrowUp'], 1)
      await click(page, '.wear-watch .wear-surface-confirm')
      await awaitStatus('3 swim 8 1:29', 'one action with 29')
      await staysAt('3 swim 8 1:29', 'no action for the hours')
    },
  )

  await suite.step('the close button closes the surface without an action', async () => {
    await click(page, '.wear-watch [data-wear-key="sport"]')
    await page.waitFor(() => surfaceShown(page), 'the surface')
    await press(page, '.wear-watch .wear-surface .wear-wheel', ['ArrowDown'])
    if (!(await click(page, '.wear-watch .wear-surface-close'))) throw new Error('no close button')
    await page.waitFor(async () => !(await surfaceShown(page)), 'the surface closed')
    await staysAt('3 swim 8 1:29', 'no action')
  })

  await suite.step(
    'in the Wear OS skin a field opens the picker and confirm sends one action',
    async () => {
      if (!(await chooseOption(page, 'select[aria-label=Skin]', 'Wear OS')))
        throw new Error('no Wear OS skin to choose')
      await page.waitFor(
        () =>
          page.evaluate(`document.querySelectorAll('.wear-watch .wear-picker-field').length === 3`),
        'three fields',
      )
      if (!(await click(page, '.wear-watch [data-wear-key="minutes"]'))) throw new Error('no field')
      await page.waitFor(() => surfaceShown(page), 'the surface')
      await press(page, '.wear-watch .wear-surface .wear-wheel', ['ArrowDown', 'ArrowDown'])
      await staysAt('3 swim 8 1:29', 'no action before confirm')
      await click(page, '.wear-watch .wear-surface-confirm')
      await awaitStatus('4 swim 10 1:29', 'one action with 10')
      if (await surfaceShown(page)) throw new Error('the surface stays open after confirm')
      await staysAt('4 swim 10 1:29', 'no second action')
    },
  )

  await suite.step(
    'confirm on the surface of a group sends one action, for the picker that changed',
    async () => {
      if (!(await click(page, '.wear-watch [data-wear-key="time"]')))
        throw new Error('no group field')
      await page.waitFor(
        () =>
          page.evaluate(
            `document.querySelectorAll('.wear-watch .wear-surface .wear-wheel').length === 2`,
          ),
        'the surface of the group',
      )
      await press(page, '.wear-watch .wear-surface .wear-wheel', ['ArrowDown', 'ArrowDown'], 0)
      await click(page, '.wear-watch .wear-surface-confirm')
      await awaitStatus('5 swim 10 3:29', 'one action with 3')
      await staysAt('5 swim 10 3:29', 'no action for the minutes')
    },
  )

  await suite.step(
    'Escape closes the surface without an action and stays on the screen',
    async () => {
      await click(page, '.wear-watch [data-wear-key="sport"]')
      await page.waitFor(() => surfaceShown(page), 'the surface')
      await press(page, '.wear-watch .wear-surface .wear-wheel', ['ArrowDown', 'Escape'])
      await page.waitFor(async () => !(await surfaceShown(page)), 'the surface closed')
      await staysAt('5 swim 10 3:29', 'no action')
      if ((await previewTitle(page)) !== 'Pickers') throw new Error('Escape left the screen')
    },
  )

  page.expectNoErrors()
})
