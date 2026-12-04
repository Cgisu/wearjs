// The inspector answers a plugin call with a failure, in the browser preview.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  chooseOption,
  clickByText,
  clickPreview,
  clickTab,
  previewText,
  previewTitle,
} from './lib/inspector.mjs'

// An app that shows the code of a failed Storage call on screen, with a count
// so that two equal results in a row can be told apart.
const APP = `import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'

const app = defineApp({
  state: { count: 0, result: 'none' },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Answers',
        body: [
          WText('result ' + state.count + ' ' + state.result),
          WButton({
            label: 'Load',
            onTap: () =>
              Storage.get({ key: 'goal' }).then(
                () => set({ count: state.count + 1, result: 'ok' }),
                error => set({ count: state.count + 1, result: error.code }),
              ),
          }),
        ],
      }),
  },
})

app.start()
`

await runSuite('answers to plugin calls from the inspector', async suite => {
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
      `screenshot: ${await page.screenshot('answers-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const result = async () => /result (\d+ \S+)/.exec(await previewText(page))?.[1] ?? ''
  const load = async expected => {
    if (!(await clickPreview(page, '^Load$'))) throw new Error('no Load button in the preview')
    await page.waitFor(
      async () => (await result()) === expected,
      `the preview to show "result ${expected}"`,
    )
  }
  const setInput = (selector, value) =>
    page.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)})
      if (!input) return false
      input.value = ${JSON.stringify(value)}
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
  const pickRepeat = every =>
    page.evaluate(`(() => {
      const radios = [...document.querySelectorAll('.wd-panel .answer-repeat input[type=radio]')]
      const radio = radios[${every ? 1 : 0}]
      if (!radio) return false
      radio.click()
      return true
    })()`)
  const answerList = () =>
    page.evaluate(
      `[...document.querySelectorAll('.wd-panel .answer-list li .answer-text')].map(e => e.textContent.trim())`,
    )
  const status = () =>
    page.evaluate(
      `document.querySelector('.wd-panel .answers [role=status]')?.textContent.trim() ?? ''`,
    )
  const callRows = () =>
    page.evaluate(
      `[...document.querySelectorAll('.wd-panel table.calls tbody tr')].map(r => r.textContent.replace(/\\s+/g, ' ').trim())`,
    )

  await suite.step('the app renders and the Bridge panel offers its plugin', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Answers', 'the Answers screen')
    if ((await result()) !== '0 none') throw new Error(`unexpected first result: ${await result()}`)
    await clickTab(page, 'Bridge')
    await page.waitForExpression(
      `[...(document.querySelector('.wd-panel select[aria-label="Plugin to answer"]')?.options ?? [])].some(o => o.value === 'Storage')`,
      'the answer form to offer the Storage plugin',
    )
  })

  await suite.step('the panel lists a call the development fallback answered', async () => {
    await load('1 ok')
    await page.waitFor(
      async () => (await callRows()).some(row => /Storage\.get.*ok.*fallback/.test(row)),
      'the Storage.get call marked "fallback"',
    )
  })

  await suite.step("the next call fails with a failure of the plugin's table", async () => {
    if (!(await chooseOption(page, '.wd-panel select[aria-label="Plugin to answer"]', 'Storage')))
      throw new Error('no Storage option')
    if (!(await setInput('.wd-panel input[aria-label="Method to answer"]', 'get')))
      throw new Error('no method field')
    await page.waitForExpression(
      `[...(document.querySelector('.wd-panel select[aria-label="Failure to answer with"]')?.options ?? [])].some(o => o.textContent.trim() === 'getNeedsKey (INVALID_ARGUMENT)')`,
      'the failure list to offer getNeedsKey for Storage.get',
    )
    // Failures of other methods are not offered.
    const offered = await page.evaluate(
      `[...document.querySelector('.wd-panel select[aria-label="Failure to answer with"]').options].map(o => o.value)`,
    )
    if (offered.includes('setNeedsKeyAndValue'))
      throw new Error(`a failure of Storage.set is offered for Storage.get: ${offered.join(', ')}`)
    if (
      !(await chooseOption(
        page,
        '.wd-panel select[aria-label="Failure to answer with"]',
        'getNeedsKey (INVALID_ARGUMENT)',
      ))
    )
      throw new Error('could not choose getNeedsKey')
    if (!(await pickRepeat(false))) throw new Error('no "Next call" choice')
    if (!(await clickByText(page, '.wd-panel .answer-form button', '^Set answer$')))
      throw new Error('no Set answer button')
    await page.waitFor(
      async () => (await answerList()).includes('Storage.get: INVALID_ARGUMENT, next call'),
      'the app to report the answer it holds',
    )
    await load('2 INVALID_ARGUMENT')
    await page.waitFor(
      async () => (await answerList()).length === 0,
      'the answer to be used up by the call',
    )
    await page.waitFor(
      async () => /Storage\.get was answered with INVALID_ARGUMENT/.test(await status()),
      'the panel to say which call used the answer',
    )
    const rows = await callRows()
    if (!rows.some(row => /Storage\.get.*error.*INVALID_ARGUMENT.*answered/.test(row)))
      throw new Error(`no answered Storage.get call with its code in the list: ${rows.join(' | ')}`)
    // The next call reaches the development fallback again.
    await load('3 ok')
  })

  await suite.step('a denied permission answers every call until it is cleared', async () => {
    if (
      !(await chooseOption(
        page,
        '.wd-panel select[aria-label="Failure to answer with"]',
        'Permission denied (PERMISSION_DENIED)',
      ))
    )
      throw new Error('no permission-denied choice')
    if (!(await pickRepeat(true))) throw new Error('no "Every call" choice')
    if (!(await clickByText(page, '.wd-panel .answer-form button', '^Set answer$')))
      throw new Error('no Set answer button')
    await page.waitFor(
      async () =>
        (await answerList()).includes('Storage.get: PERMISSION_DENIED, every call until cleared'),
      'the app to hold the permission-denied answer',
    )
    await load('4 PERMISSION_DENIED')
    await load('5 PERMISSION_DENIED')
    if (!(await clickByText(page, '.wd-panel .answer-list button', '^Clear$')))
      throw new Error('no Clear button beside the answer')
    await page.waitFor(async () => (await answerList()).length === 0, 'the answer to be cleared')
    await load('6 ok')
  })

  await suite.step(
    'the app refuses a failure that is not in the table, and the panel says why',
    async () => {
      await page.evaluate(
        `window.__WEAR_DEVTOOLS__.send({ type: 'setPluginAnswer', plugin: 'Storage', method: 'get', answer: { kind: 'failure', failure: 'melted' } })`,
      )
      await page.waitFor(
        async () =>
          (await status()) ===
          'Refused by the app: Storage has no failure "melted" in its failure table.',
        'the refusal in the panel',
      )
      if ((await answerList()).length !== 0) throw new Error('a refused answer is listed')
      await load('7 ok')
    },
  )

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
