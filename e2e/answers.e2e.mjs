// The inspector answers a plugin call as a shell would, in the browser preview.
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

// An app that shows what its last plugin call settled with: the code of a
// failure, `ok`, or the state of the heart-rate permission, with a count so
// that two equal results in a row can be told apart. The showcase example
// is used because it links the Health plugin; Greeter is a plugin of the app.
const APP = `import { registerPlugin } from '@wearjs/core'
import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'
import { Health } from '@wearjs/plugin-health'

const Greeter = registerPlugin<{ greet(): Promise<string> }>('Greeter', {
  dev: { greet: async () => 'hello' },
})

const app = defineApp({
  state: { count: 0, result: 'none' },
  screens: {
    home: ({ state, set }) => {
      const show = (result: string) => set({ count: state.count + 1, result })
      const failed = (error: { code?: string }) => show(String(error.code))
      return WScreen({
        title: 'Answers',
        body: [
          WText('result ' + state.count + ' ' + state.result),
          WButton({
            label: 'Load',
            onTap: () => Storage.get({ key: 'goal' }).then(() => show('ok'), failed),
          }),
          WButton({
            label: 'Ask',
            onTap: () =>
              Health.requestPermissions({ read: ['heartRate'] }).then(
                status => show('heartRate-' + status.heartRate),
                failed,
              ),
          }),
          WButton({
            label: 'Greet',
            onTap: () => Greeter.greet().then(() => show('ok'), failed),
          }),
          WButton({
            label: 'Check',
            onTap: () =>
              Health.checkPermissions().then(status => show('heartRate-' + status.heartRate), failed),
          }),
        ],
      })
    },
  },
})

app.start()
`

const PLUGIN = '.wd-panel select[aria-label="Plugin to answer"]'
const METHOD = '.wd-panel input[aria-label="Method to answer"]'
const ANSWER = '.wd-panel select[aria-label="Answer of the call"]'

await runSuite('answers to plugin calls from the inspector', async suite => {
  const project = createProject({ example: 'tempo' })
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
  const tap = async (label, expected) => {
    if (!(await clickPreview(page, `^${label}$`))) throw new Error(`no ${label} button`)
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
  const offered = () =>
    page.evaluate(
      `[...(document.querySelector(${JSON.stringify(ANSWER)})?.options ?? [])].map(o => o.textContent.trim())`,
    )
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
  const lastError = () =>
    page.evaluate(
      `(globalThis.__WEAR_DEVTOOLS__.buffered().filter(e => e.type === 'bridge' && e.phase === 'response').pop() || {}).error ?? ''`,
    )
  /** Fill the form and set the answer; `params` maps a placeholder to its value. */
  const setAnswer = async ({ plugin, method, answer, params = {}, every = false }) => {
    if (!(await chooseOption(page, PLUGIN, plugin))) throw new Error(`no ${plugin} option`)
    if (!(await setInput(METHOD, method))) throw new Error('no method field')
    await page.waitFor(
      async () => (await offered()).includes(answer),
      `the answer list to offer "${answer}" for ${plugin}.${method}`,
    )
    if (!(await chooseOption(page, ANSWER, answer))) throw new Error(`could not choose ${answer}`)
    for (const [name, value] of Object.entries(params)) {
      if (!(await setInput(`.wd-panel input[aria-label="Value for ${name}"]`, value)))
        throw new Error(`no field for {${name}}`)
    }
    if (!(await pickRepeat(every))) throw new Error('no choice of calls')
    if (!(await clickByText(page, '.wd-panel .answer-form button', '^Set answer$')))
      throw new Error('no Set answer button')
  }

  await suite.step('the app renders and the Bridge panel offers its plugins', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Answers', 'the Answers screen')
    if ((await result()) !== '0 none') throw new Error(`unexpected first result: ${await result()}`)
    await clickTab(page, 'Bridge')
    await page.waitForExpression(
      `['Storage', 'Health'].every(name => [...(document.querySelector(${JSON.stringify(PLUGIN)})?.options ?? [])].some(o => o.value === name))`,
      'the answer form to offer the Storage and Health plugins',
    )
  })

  await suite.step('the panel lists a call the development fallback answered', async () => {
    await tap('Load', '1 ok')
    await page.waitFor(
      async () => (await callRows()).some(row => /Storage\.get.*ok.*fallback/.test(row)),
      'the Storage.get call marked "fallback"',
    )
  })

  await suite.step("the next call fails with a failure of the plugin's table", async () => {
    await setAnswer({
      plugin: 'Storage',
      method: 'get',
      answer: 'getNeedsKey (INVALID_ARGUMENT)',
    })
    // Failures of other methods are not offered.
    if ((await offered()).some(label => label.startsWith('setNeedsKeyAndValue')))
      throw new Error(`a failure of Storage.set is offered for Storage.get: ${await offered()}`)
    await page.waitFor(
      async () => (await answerList()).includes('Storage.get: INVALID_ARGUMENT, next call'),
      'the app to report the answer it holds',
    )
    await tap('Load', '2 INVALID_ARGUMENT')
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
    await tap('Load', '3 ok')
  })

  await suite.step(
    "the shell's NOT_IMPLEMENTED answers every call of a plugin of the app until it is cleared",
    async () => {
      // A built-in plugin has a handler in its shell: it is not offered.
      if ((await offered()).includes('Shell: notImplemented (NOT_IMPLEMENTED)'))
        throw new Error(`NOT_IMPLEMENTED is offered for Storage.get: ${await offered()}`)
      await setAnswer({
        plugin: 'Greeter',
        method: 'greet',
        answer: 'Shell: notImplemented (NOT_IMPLEMENTED)',
        params: { platform: 'wearos' },
        every: true,
      })
      await page.waitFor(
        async () =>
          (await answerList()).includes('Greeter.greet: NOT_IMPLEMENTED, every call until cleared'),
        'the app to hold the NOT_IMPLEMENTED answer',
      )
      await tap('Greet', '4 NOT_IMPLEMENTED')
      await tap('Greet', '5 NOT_IMPLEMENTED')
      if ((await lastError()) !== 'Greeter.greet is not implemented on wearos')
        throw new Error(`not the shell's message: ${await lastError()}`)
      if (!(await clickByText(page, '.wd-panel .answer-list button', '^Clear$')))
        throw new Error('no Clear button beside the answer')
      await page.waitFor(async () => (await answerList()).length === 0, 'the answer to be cleared')
      await tap('Greet', '6 ok')
    },
  )

  await suite.step("the shell's DISABLED names the plugin's capability", async () => {
    await setAnswer({ plugin: 'Storage', method: 'get', answer: 'Shell: disabled (DISABLED)' })
    await page.waitFor(
      async () => (await answerList()).includes('Storage.get: DISABLED, next call'),
      'the app to hold the DISABLED answer',
    )
    await tap('Load', '7 DISABLED')
    const message =
      'Storage is disabled: set "capabilities": { "storage": true } in wear.config.json and run wear sync'
    if ((await lastError()) !== message)
      throw new Error(`not the shell's message: ${await lastError()}`)
  })

  await suite.step(
    'a permission request resolves with every permission denied, and the fallback agrees',
    async () => {
      await setAnswer({
        plugin: 'Health',
        method: 'requestPermissions',
        answer: 'Every permission denied (resolves)',
      })
      await page.waitFor(
        async () =>
          (await answerList()).includes(
            'Health.requestPermissions: every permission denied, next call',
          ),
        'the app to hold the denial',
      )
      await tap('Ask', '8 heartRate-denied')
      const rows = await callRows()
      if (!rows.some(row => /Health\.requestPermissions.*ok.*answered/.test(row)))
        throw new Error(`no answered request that resolved: ${rows.join(' | ')}`)
      // The development fallback recorded the denial.
      await tap('Check', '9 heartRate-denied')
      await tap('Ask', '10 heartRate-denied')
    },
  )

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
      await tap('Load', '11 ok')
    },
  )

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
