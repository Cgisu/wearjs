// The dev page's bar and the watch beside the inspector: the divider moves
// with the mouse and the keyboard and keeps its place over a reload, the watch
// hides and comes back, Dim screen reaches the device on show, and nothing is
// cut off in a wide, a medium and a narrow window.
import { launchBrowser } from './lib/browser.mjs'
import { createDeviceClient } from './lib/device-client.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  chooseTarget,
  chosenTarget,
  clickToolbar,
  pageStatus,
  previewTitle,
  WEB_TARGET,
} from './lib/inspector.mjs'

const STACK_BELOW = 900

await runSuite('the bar and the watch of the dev page', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  const dev = await startDev(project, ['--devices'])
  suite.cleanup(() => dev.stop())
  const device = createDeviceClient({
    device: dev.device,
    platform: 'wearos',
    name: 'Scripted watch',
    shell: project.shellFingerprint('wearos'),
  })
  suite.cleanup(() => device.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(async () => `screenshot: ${await page.screenshot('page-bar-failure')}`)

  const resize = (width, height) =>
    page.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })
  const box = selector =>
    page.evaluate(
      `(() => { const { x, y, width, height } = document.querySelector('${selector}').getBoundingClientRect(); return { x, y, width, height } })()`,
    )
  const mouse = (type, x, y) =>
    page.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    })

  await suite.step('the bar names the app and says where it runs', async () => {
    await resize(1280, 800)
    await page.waitFor(async () => (await previewTitle(page)) === 'Workouts', 'the app')
    const name = await page.evaluate("document.querySelector('.wear-toolbar h1')?.textContent")
    if (name !== 'Workouts') throw new Error(`the bar names "${name}"`)
    if ((await pageStatus(page)) !== 'Running on this computer')
      throw new Error(`the bar says "${await pageStatus(page)}"`)
  })

  await suite.step('Dim screen reaches the device on show', async () => {
    await device.start()
    await page.waitFor(
      async () => (await chosenTarget(page)) === 'Scripted watch',
      'the page to show the device',
    )
    await page.waitFor(() => clickToolbar(page, 'Dim screen'), 'the Dim screen button')
    await device.waitForCommand(
      command => command.channel === 'display' && command.state === 'dimmed',
      'the display instruction to arrive',
    )
    await chooseTarget(page, WEB_TARGET)
  })

  for (const [width, height] of [
    [1280, 800],
    [760, 900],
    [420, 860],
  ]) {
    await suite.step(`at ${width} px nothing is cut off and the divider moves`, async () => {
      await resize(width, height)
      const stacked = width <= STACK_BELOW
      await page.waitFor(
        () =>
          page.evaluate(
            `document.querySelector('.wear-main').classList.contains('wear-stacked') === ${stacked}`,
          ),
        'the layout of this width',
      )
      const cut = await page.evaluate(`(() => {
        const outside = [...document.querySelectorAll('.wear-toolbar > *, .wear-stage-side > *, .wear-stage-tools > *, .wear-watch')]
          .filter(e => e.getClientRects().length > 0)
          .filter(e => { const b = e.getBoundingClientRect(); return b.left < -1 || b.right > innerWidth + 1 })
          .map(e => e.className || e.textContent.slice(0, 20))
        const w = document.querySelector('.wear-watch:not([hidden])').getBoundingClientRect()
        const s = document.querySelector('.wear-stage-side').getBoundingClientRect()
        const covered = Math.min(w.right, s.right) - Math.max(w.left, s.left) > 1 && Math.min(w.bottom, s.bottom) - Math.max(w.top, s.top) > 1
        return covered ? [...outside, 'the watch covers its note'] : outside
      })()`)
      if (cut.length > 0) throw new Error(cut.join(', '))

      const side = stacked ? 'height' : 'width'
      const before = (await box('.wear-stage'))[side]
      const grip = await box('.wear-grip')
      const x = grip.x + grip.width / 2
      const y = grip.y + grip.height / 2
      const [dx, dy] = stacked ? [0, 60] : [90, 0]
      await mouse('mousePressed', x, y)
      await mouse('mouseMoved', x + dx / 2, y + dy / 2)
      await mouse('mouseMoved', x + dx, y + dy)
      await mouse('mouseReleased', x + dx, y + dy)
      const moved = (await box('.wear-stage'))[side] - before
      if (Math.abs(moved - (dx + dy)) > 2)
        throw new Error(`the divider moved by ${moved} px, the mouse by ${dx + dy} px`)
    })
  }

  await suite.step('the divider takes the arrow keys and keeps its place', async () => {
    await resize(1280, 800)
    await page.waitForExpression(
      "!document.querySelector('.wear-main').classList.contains('wear-stacked')",
      'the wide layout',
    )
    const before = (await box('.wear-stage')).width
    await page.evaluate("document.querySelector('.wear-grip').focus()")
    for (const type of ['keyDown', 'keyUp']) {
      await page.send('Input.dispatchKeyEvent', {
        type,
        key: 'ArrowRight',
        code: 'ArrowRight',
        windowsVirtualKeyCode: 39,
      })
    }
    const after = (await box('.wear-stage')).width
    if (after <= before) throw new Error(`ArrowRight moved it from ${before} to ${after} px`)
    await clickToolbar(page, 'Reload app')
    await page.waitFor(
      async () => (await previewTitle(page)) === 'Workouts' && (await box('.wear-stage')).width,
      'the page after a reload',
    )
    const kept = (await box('.wear-stage')).width
    if (Math.abs(kept - after) > 1) throw new Error(`after a reload it is at ${kept} px`)
  })

  await suite.step(
    'Hide watch gives its room to the inspector, Show watch brings it back',
    async () => {
      const before = (await box('.wear-panel-root')).width
      if (!(await clickToolbar(page, 'Hide watch'))) throw new Error('no Hide watch button')
      const wide = (await box('.wear-panel-root')).width
      if (wide <= before || wide < 1279) throw new Error(`the inspector is ${wide} px wide`)
      if (!(await clickToolbar(page, 'Show watch'))) throw new Error('no Show watch button')
      const again = (await box('.wear-panel-root')).width
      if (Math.abs(again - before) > 1) throw new Error(`the inspector is ${again} px wide again`)
    },
  )

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
