// The inspector answers a plugin call as a shell would, in the browser preview.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  activityLines,
  answerPlugins,
  clickByText,
  clickPreview,
  clickTab,
  heldAnswers,
  offeredAnswers,
  previewText,
  previewTitle,
  setAnswer,
  showActivity,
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
  const status = () =>
    page.evaluate(
      `document.querySelector('.wd-panel .answers [role=status]')?.textContent.trim() ?? ''`,
    )
  /** The calls the Activity tab lists; the form is on the Simulate tab, shown again after. */
  const callRows = async () => {
    await showActivity(page, 'Plugin calls')
    const lines = await activityLines(page, 'call')
    await clickTab(page, 'Simulate')
    return lines
  }
  const lastError = () =>
    page.evaluate(
      `(globalThis.__WEAR_DEVTOOLS__.buffered().filter(e => e.type === 'bridge' && e.phase === 'response').pop() || {}).error ?? ''`,
    )
  await suite.step('the app renders and the Simulate tab offers its plugins', async () => {
    await page.waitFor(async () => (await previewTitle(page)) === 'Answers', 'the Answers screen')
    if ((await result()) !== '0 none') throw new Error(`unexpected first result: ${await result()}`)
    await clickTab(page, 'Simulate')
    await page.waitFor(async () => {
      const plugins = await answerPlugins(page)
      return plugins.includes('Storage') && plugins.includes('Health')
    }, 'the answer form to offer the Storage and Health plugins')
  })

  await suite.step('Activity lists a call the development fallback answered', async () => {
    await tap('Load', '1 ok')
    await page.waitFor(
      async () =>
        (await callRows()).some(row => /^Storage\.get \|.*\| Done \|.*fallback$/.test(row)),
      'the Storage.get call marked "fallback"',
    )
  })

  await suite.step("the next call fails with a failure of the plugin's table", async () => {
    await setAnswer(page, {
      plugin: 'Storage',
      method: 'get',
      answer: 'INVALID_ARGUMENT (getNeedsKey)',
    })
    // Failures of other methods are not offered.
    if ((await offeredAnswers(page)).some(label => label.includes('setNeedsKeyAndValue')))
      throw new Error(
        `a failure of Storage.set is offered for Storage.get: ${await offeredAnswers(page)}`,
      )
    await page.waitFor(
      async () =>
        (await heldAnswers(page)).includes('The next call of Storage.get gets INVALID_ARGUMENT.'),
      'the app to report the answer it holds',
    )
    await tap('Load', '2 INVALID_ARGUMENT')
    await page.waitFor(
      async () => (await heldAnswers(page)).length === 0,
      'the answer to be used up by the call',
    )
    await page.waitFor(
      async () => /^Storage\.get got INVALID_ARGUMENT at /.test(await status()),
      'the panel to say which call used the answer',
    )
    const rows = await callRows()
    if (!rows.some(row => /^Storage\.get \|.*\| Failed \| INVALID_ARGUMENT \| answered$/.test(row)))
      throw new Error(`no answered Storage.get call with its code in the list: ${rows.join(' | ')}`)
    await tap('Load', '3 ok')
  })

  await suite.step(
    "the shell's NOT_IMPLEMENTED answers every call of a plugin of the app until it is removed",
    async () => {
      // A built-in plugin has a handler in its shell: it is not offered.
      if ((await offeredAnswers(page)).includes('NOT_IMPLEMENTED (not built for this watch)'))
        throw new Error(`NOT_IMPLEMENTED is offered for Storage.get: ${await offeredAnswers(page)}`)
      await setAnswer(page, {
        plugin: 'Greeter',
        method: 'greet',
        answer: 'NOT_IMPLEMENTED (not built for this watch)',
        params: { platform: 'wearos' },
        every: true,
      })
      await page.waitFor(
        async () =>
          (await heldAnswers(page)).includes(
            'Every call of Greeter.greet gets NOT_IMPLEMENTED, until you remove this.',
          ),
        'the app to hold the NOT_IMPLEMENTED answer',
      )
      await tap('Greet', '4 NOT_IMPLEMENTED')
      await tap('Greet', '5 NOT_IMPLEMENTED')
      if ((await lastError()) !== 'Greeter.greet is not implemented on wearos')
        throw new Error(`not the shell's message: ${await lastError()}`)
      if (!(await clickByText(page, '.wd-panel .answer-list button', '^Remove$')))
        throw new Error('no Remove button beside the answer')
      await page.waitFor(
        async () => (await heldAnswers(page)).length === 0,
        'the answer to be removed',
      )
      await tap('Greet', '6 ok')
    },
  )

  await suite.step("the shell's DISABLED names the plugin's capability", async () => {
    await setAnswer(page, {
      plugin: 'Storage',
      method: 'get',
      answer: 'DISABLED (turned off in wear.config.json)',
    })
    await page.waitFor(
      async () => (await heldAnswers(page)).includes('The next call of Storage.get gets DISABLED.'),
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
      await setAnswer(page, {
        plugin: 'Health',
        method: 'requestPermissions',
        answer: 'every permission denied',
      })
      await page.waitFor(
        async () =>
          (await heldAnswers(page)).includes(
            'The next call of Health.requestPermissions gets every permission denied.',
          ),
        'the app to hold the denial',
      )
      await tap('Ask', '8 heartRate-denied')
      const rows = await callRows()
      if (!rows.some(row => /^Health\.requestPermissions \|.*\| Done \|.*answered$/.test(row)))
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
          'The app refused the change: Storage has no failure "melted" in its failure table.',
        'the refusal in the panel',
      )
      if ((await heldAnswers(page)).length !== 0) throw new Error('a refused answer is listed')
      await tap('Load', '11 ok')
    },
  )

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
