// A reload of the preview after a source edit keeps the app's place: the
// snapshot the runtime saves for a relaunch (`restore`) is offered to the new
// bundle, which opens on the same screen with the same state.
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { clickPreview, clickToolbar, previewText, previewTitle } from './lib/inspector.mjs'

await runSuite('a reload that keeps the app’s place', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  // The workouts example with a snapshot for a relaunch.
  project.edit(source => source.replace('const app = defineApp({\n', '$&  restore: true,\n'))
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('reload-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const waitTitle = (expected, description = `the preview to show the "${expected}" screen`) =>
    page.waitFor(async () => (await previewTitle(page)) === expected, description, {
      timeout: 60000,
    })
  const detailsOn = () =>
    page.evaluate(
      `(() => { const t = document.querySelector('.wear-watch .wear-toggle'); return t ? t.classList.contains('wear-on') : null })()`,
    )
  const rebuilds = () => (dev.output.match(/rebuilt in \d+ ms/g) ?? []).length
  /** Edit the source and wait for the rebuild and for the page to load again. */
  const editAndReload = async transform => {
    const before = rebuilds()
    await page.evaluate('window.__e2eBeforeChange = true')
    project.edit(transform)
    await page.waitFor(() => rebuilds() > before, 'wear dev to rebuild after the change', {
      timeout: 60000,
    })
    await page.waitForExpression(
      'window.__e2eBeforeChange !== true',
      'the page to reload with the new bundle',
      { timeout: 60000 },
    )
  }

  await suite.step('the state changes and the app goes to a detail screen', async () => {
    await waitTitle('Workouts')
    if ((await detailsOn()) !== true) throw new Error('"Show details" does not start on')
    if (!(await clickPreview(page, '^Show details'))) throw new Error('no "Show details" toggle')
    await page.waitFor(async () => (await detailsOn()) === false, 'the toggle to turn off')
    if (!(await clickPreview(page, '^Outdoor Run'))) throw new Error('no "Outdoor Run" row')
    await waitTitle('Outdoor Run')
  })

  await suite.step('after an edit the page reloads on the same screen', async () => {
    await editAndReload(source => source.replace("label: 'Finish',", "label: 'Finish now',"))
    await waitTitle('Outdoor Run', 'the reloaded page to show the detail screen')
    await page.waitFor(
      async () => (await previewText(page)).includes('Finish now'),
      'the edited button on the restored screen',
    )
  })

  await suite.step('the screen below and the state came back with it', async () => {
    // The restored screen has a screen below it, so the preview draws a back button.
    const back = await page.evaluate(
      `(() => { const b = document.querySelector('.wear-watch .wear-back'); if (!b) return false; b.click(); return true })()`,
    )
    if (!back) throw new Error('the restored screen has no back button')
    await waitTitle('Workouts', 'back to the screen below')
    if ((await detailsOn()) !== false)
      throw new Error('"Show details" is on again: the state was not restored')
  })

  await suite.step('a snapshot of a screen the new bundle has not is dropped', async () => {
    if (!(await clickPreview(page, '^Outdoor Run'))) throw new Error('no "Outdoor Run" row')
    await waitTitle('Outdoor Run')
    await editAndReload(source =>
      source.replace('    detail: ({ params, back }) => {', '    workout: ({ params, back }) => {'),
    )
    await waitTitle('Workouts', 'the reloaded page to start at the first screen')
    if ((await detailsOn()) !== true) throw new Error('the dropped snapshot set the state')
  })

  await suite.step('the toolbar’s Reload starts the app again at its first screen', async () => {
    await editAndReload(source =>
      source.replace('    workout: ({ params, back }) => {', '    detail: ({ params, back }) => {'),
    )
    await waitTitle('Workouts')
    if (!(await clickPreview(page, '^Outdoor Run'))) throw new Error('no "Outdoor Run" row')
    await waitTitle('Outdoor Run')
    await page.evaluate('window.__e2eBeforeChange = true')
    if (!(await clickToolbar(page, 'Reload app'))) throw new Error('no Reload button')
    await page.waitForExpression('window.__e2eBeforeChange !== true', 'the page to reload', {
      timeout: 60000,
    })
    await waitTitle('Workouts', 'the app to start at its first screen')
  })

  await suite.step('no page errors', async () => {
    page.expectNoErrors()
  })
})
