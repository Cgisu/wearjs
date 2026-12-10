// An input in the dev page's preview: typing sends nothing, Enter sends the
// text once (cut to maxLength), an empty Enter sends the empty string, and
// Escape or leaving the field sends nothing and puts the app's value back.
import { launchBrowser } from './lib/browser.mjs'
import { sleep } from './lib/env.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { chooseOption, pressKey, previewTitle, typeText } from './lib/inspector.mjs'

// The handler counts the actions it receives; the first line shows the count
// and the text the app holds in brackets.
const APP = `import { defineApp, WScreen, WInput, WText } from '@wearjs/ui'

defineApp({
  state: { note: 'Easy', actions: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Input',
        body: [
          WText(state.actions + ' [' + state.note + ']', { key: 'status' }),
          WInput({
            key: 'note',
            label: 'Note',
            placeholder: 'Add a note',
            maxLength: 12,
            value: state.note,
            onChange: note => set({ note, actions: state.actions + 1 }),
          }),
        ],
      }),
  },
}).start()
`

/** How long a step waits to see that no further action arrives. */
const SETTLE_MS = 900

const FIELD = '.wear-watch .wear-input-text'

const status = page =>
  page.evaluate(
    `document.querySelector('.wear-watch [data-wear-key="status"]')?.textContent ?? null`,
  )

const fieldValue = page =>
  page.evaluate(`document.querySelector(${JSON.stringify(FIELD)})?.value ?? null`)

/** Focuses the field and selects its text, so typing replaces it. */
const focusField = page =>
  page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(FIELD)})
    if (!el) return false
    el.focus()
    el.select()
    return document.activeElement === el
  })()`)

await runSuite('an input in the preview', async suite => {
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
      `screenshot: ${await page.screenshot('input-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const awaitStatus = (text, what) => page.waitFor(async () => (await status(page)) === text, what)

  /** Waits a moment and checks the count has not moved on. */
  const staysAt = async (text, what) => {
    await sleep(SETTLE_MS)
    const now = await status(page)
    if (now !== text) throw new Error(`${what}: expected "${text}", got "${now}"`)
  }

  await suite.step('the field renders with its label and value in the watchOS skin', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Input', 'the Input screen')
    if (!(await chooseOption(page, 'select[aria-label=Skin]', 'watchOS')))
      throw new Error('no watchOS skin to choose')
    await awaitStatus('0 [Easy]', 'the first render')
    const shown = await page.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(FIELD)})
      const label = document.querySelector('.wear-watch .wear-input-label')
      return el && [label?.textContent, el.value, el.getAttribute('aria-label'), el.placeholder, el.maxLength].join('|')
    })()`)
    if (shown !== 'Note|Easy|Note|Add a note|12') throw new Error(`the field shows "${shown}"`)
  })

  await suite.step('typing sends nothing, and Enter sends the text once', async () => {
    if (!(await focusField(page))) throw new Error('the field takes no focus')
    await typeText(page, 'Tempo run')
    await staysAt('0 [Easy]', 'no action while typing')
    await pressKey(page, 'Enter')
    await awaitStatus('1 [Tempo run]', 'one action with the text')
    await staysAt('1 [Tempo run]', 'no second action')
  })

  await suite.step('the sent text is cut to maxLength', async () => {
    await focusField(page)
    await page.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(FIELD)})
      el.removeAttribute('maxlength')
    })()`)
    await typeText(page, 'Long intervals')
    await pressKey(page, 'Enter')
    await awaitStatus('2 [Long interva]', 'one action with twelve characters')
  })

  await suite.step('Escape sends nothing and puts the value back', async () => {
    await focusField(page)
    await typeText(page, 'Discarded')
    await pressKey(page, 'Escape')
    await staysAt('2 [Long interva]', 'no action')
    const value = await fieldValue(page)
    if (value !== 'Long interva') throw new Error(`the field holds "${value}" after Escape`)
    if ((await previewTitle(page)) !== 'Input') throw new Error('Escape left the screen')
  })

  await suite.step('leaving the field sends nothing and puts the value back', async () => {
    await focusField(page)
    await typeText(page, 'Left behind')
    await page.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).blur()`)
    await staysAt('2 [Long interva]', 'no action')
    const value = await fieldValue(page)
    if (value !== 'Long interva') throw new Error(`the field holds "${value}" after leaving it`)
  })

  await suite.step('in the Wear OS skin an empty Enter sends the empty string', async () => {
    if (!(await chooseOption(page, 'select[aria-label=Skin]', 'Wear OS')))
      throw new Error('no Wear OS skin to choose')
    await page.waitFor(
      async () => (await fieldValue(page)) === 'Long interva',
      'the field in the Wear OS skin',
    )
    await focusField(page)
    // Clear the field the way an edit does: the value changes and an input event follows.
    await page.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(FIELD)})
      el.value = ''
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    if ((await fieldValue(page)) !== '') throw new Error('the field is not empty')
    await pressKey(page, 'Enter')
    await awaitStatus('3 []', 'one action with the empty string')
    await staysAt('3 []', 'no second action')
    const placeholder = await page.evaluate(
      `document.querySelector(${JSON.stringify(FIELD)}).placeholder`,
    )
    if (placeholder !== 'Add a note') throw new Error(`the placeholder is "${placeholder}"`)
  })

  page.expectNoErrors()
})
