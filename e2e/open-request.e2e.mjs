// Open requests in the dev page: the Navigation panel's Open request form and
// the outcome in its history, and a notification chosen in the browser
// preview's fallback handing its `open` to the app. The workouts example is
// edited in the copy so that its detail screen declares `open` and its home
// screen has a button that posts a notification with `open` and chooses it.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, openOnDetail, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  clickPreview,
  clickTab,
  panelText,
  previewTitle,
  sendOpenRequest,
  showScreen,
  treeText,
  waitForHistoryLine,
} from './lib/inspector.mjs'

/** The workouts app with `open` on its detail screen and a Notify button. */
const withOpenRequests = source =>
  openOnDetail(source)
    .replace(
      "import { Haptics } from '@wearjs/plugin-haptics'\n",
      `import { Haptics } from '@wearjs/plugin-haptics'
import { Notifications } from '@wearjs/plugin-notifications'

// A notification with open, chosen at once, as a tap on it would be.
const notify = () =>
  Notifications.schedule({
    notifications: [
      { id: 'e2e-open', title: 'Yoga', open: { route: 'detail', params: { workout: 'yoga' } } },
    ],
  }).then(() => Notifications.choose('e2e-open'))
`,
    )
    .replace(
      '            WToggle({',
      "            WButton({ label: 'Notify', onTap: () => { notify() } }),\n            WToggle({",
    )

/** The navigation events with `open` the app reported, oldest first. */
const openEvents = page =>
  page.evaluate(
    "(globalThis.__WEAR_DEVTOOLS__?.buffered() ?? []).filter(e => e.type === 'navigation' && e.open).map(e => ({ ...e.open, stack: e.stack.map(f => f.screenId).join(' > ') }))",
  )

await runSuite('open requests in the dev page', async suite => {
  const project = createProject({
    links: { 'plugin-notifications': 'packages/plugins/notifications' },
  })
  suite.cleanup(() => project.remove())
  project.edit(withOpenRequests)
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('open-request-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const title = () => previewTitle(page)
  const waitTitle = expected =>
    page.waitFor(async () => (await title()) === expected, `the preview to show "${expected}"`)
  const waitOpenEvents = (count, description) =>
    page.waitFor(async () => {
      const events = await openEvents(page)
      return events.length >= count ? events : undefined
    }, description)

  await suite.step('the edited app renders and the Navigation panel offers the form', async () => {
    await waitTitle('Workouts')
    await showScreen(page)
    await page.waitFor(
      async () => (await treeText(page)).includes('Notify'),
      'the inspector tree to show the Notify button',
    )
    await clickTab(page, 'Navigation')
    await page.waitFor(
      async () =>
        /Open request.*Route.*Detail \(JSON object, optional\)/i.test(await panelText(page)),
      'the Open request form in the Navigation panel',
    )
  })

  await suite.step('an empty route is refused in the form and nothing is sent', async () => {
    if (!(await sendOpenRequest(page, { route: ' ' }))) throw new Error('no Open request form')
    await page.waitFor(
      async () =>
        (await panelText(page)).includes('Enter a route: the id of a screen that declares open.'),
      'the form to name the missing route',
    )
    if ((await openEvents(page)).length !== 0) throw new Error('a request was sent')
  })

  await suite.step('a request for a screen that declares open opens it', async () => {
    await sendOpenRequest(page, {
      route: 'detail',
      params: '{"workout": "swim"}',
      detail: '{"note": "e2e"}',
    })
    await waitTitle('Pool Swim')
    const [event] = await waitOpenEvents(1, 'a navigation event with open')
    if (
      event.source !== 'devtools' ||
      event.route !== 'detail' ||
      event.outcome !== 'opened' ||
      event.stack !== 'home > detail'
    )
      throw new Error(`unexpected navigation event: ${JSON.stringify(event)}`)
    await waitForHistoryLine(
      page,
      /Opened home > detail open request from devtools for detail/,
      'the newest history line to read "Opened … open request from devtools for detail"',
    )
  })

  await suite.step('the same request again leaves the top screen unchanged', async () => {
    await sendOpenRequest(page, { route: 'detail', params: '{"workout": "swim"}' })
    const events = await waitOpenEvents(2, 'a second navigation event with open')
    if (events[1].outcome !== 'unchanged' || events[1].stack !== 'home > detail')
      throw new Error(`unexpected navigation event: ${JSON.stringify(events[1])}`)
    await waitForHistoryLine(
      page,
      /Unchanged home > detail/,
      'the newest history line to read "Unchanged"',
    )
    if ((await title()) !== 'Pool Swim') throw new Error(`the screen changed to ${await title()}`)
  })

  await suite.step('a screen without open drops the request, and the line is marked', async () => {
    await sendOpenRequest(page, { route: 'home' })
    const events = await waitOpenEvents(3, 'a third navigation event with open')
    if (events[2].outcome !== 'dropped' || events[2].stack !== 'home > detail')
      throw new Error(`unexpected navigation event: ${JSON.stringify(events[2])}`)
    await waitForHistoryLine(
      page,
      /Dropped home > detail open request from devtools for home/,
      'the newest history line to read "Dropped"',
    )
    const marked = await page.evaluate(
      "document.querySelector('.history-pane .history li')?.classList.contains('blocked')",
    )
    if (marked !== true) throw new Error('the dropped request is not marked in the history')
    await page.evaluate("window.__WEAR_DEVTOOLS__.send({ type: 'back' })")
    await waitTitle('Workouts')
  })

  await suite.step('a notification chosen in the preview hands its open to the app', async () => {
    if (!(await clickPreview(page, '^Notify$'))) throw new Error('no Notify button')
    await waitTitle('Yoga')
    const events = await waitOpenEvents(4, 'the navigation event of the notification')
    const event = events[3]
    if (
      event.source !== 'notification' ||
      event.route !== 'detail' ||
      event.outcome !== 'opened' ||
      event.stack !== 'home > detail'
    )
      throw new Error(`unexpected navigation event: ${JSON.stringify(event)}`)
    await waitForHistoryLine(
      page,
      /Opened home > detail open request from notification for detail/,
      'the newest history line to name the notification',
    )
    await page.evaluate("window.__WEAR_DEVTOOLS__.send({ type: 'back' })")
    await waitTitle('Workouts')
    await clickTab(page, 'Screen')
  })

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
