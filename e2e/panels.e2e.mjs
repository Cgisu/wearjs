// The inspector's own layout, on its demo page (a recorded session): text can
// be selected and copied, the dividers move, and nothing overlaps or is cut
// off in a wide, a narrow and a very narrow panel.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchBrowser } from './lib/browser.mjs'
import { repoRoot, sleep } from './lib/env.mjs'
import { clickTab, showActivity } from './lib/inspector.mjs'
import { runSuite } from './lib/suite.mjs'

const demo = pathToFileURL(path.join(repoRoot, 'packages/devtools/dist/demo/index.html')).href
const WIDTHS = [1100, 480, 320]
const TABS = ['Activity', 'Screen', 'State', 'Navigation', 'Simulate', 'Performance']

const box = (page, selector) =>
  page.evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })()`)

const mouse = (page, type, x, y) =>
  page.send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: 1,
  })

/** Press at one point, move to another in steps, and release there. */
async function drag(page, [x1, y1], [x2, y2]) {
  const STEPS = 6
  await mouse(page, 'mousePressed', x1, y1)
  for (let i = 1; i <= STEPS; i++)
    await mouse(page, 'mouseMoved', x1 + ((x2 - x1) * i) / STEPS, y1 + ((y2 - y1) * i) / STEPS)
  await mouse(page, 'mouseReleased', x2, y2)
}

/** What is wrong with the layout of the tab shown, one line each. */
const layoutProblems = page =>
  page.evaluate(`(() => {
    const found = []
    const root = document.querySelector('.wd-root')
    const right = root.getBoundingClientRect().right
    if (root.scrollWidth > root.clientWidth + 1) found.push('the inspector is wider than its room')
    const panes = [...document.querySelectorAll('.wd-panel .split > .split-pane')].map(p => p.getBoundingClientRect())
    panes.forEach((a, i) => panes.slice(i + 1).forEach(b => {
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (across > 1 && down > 1) found.push('two panes overlap')
    }))
    for (const pane of document.querySelectorAll('.wd-panel .split-pane, .wd-panel .simulate, .wd-panel .perf'))
      if (pane.scrollWidth > pane.clientWidth + 1)
        found.push(pane.className + ' scrolls sideways by ' + (pane.scrollWidth - pane.clientWidth))
    for (const tab of document.querySelectorAll('[role=tab]'))
      if (tab.getBoundingClientRect().right > right + 1) found.push('cut off: ' + tab.textContent.trim())
    return found
  })()`)

await runSuite('the panels of the inspector', async suite => {
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())

  for (const width of WIDTHS) {
    const page = await browser.newPage({ width, height: 760 })
    await page.navigate(`${demo}?scheme=light`)
    await page.waitForExpression(
      "document.querySelectorAll('tr.line').length > 0",
      'the lines of the recorded session',
    )

    await suite.step(`${width} px: the text of a line is selected with the mouse`, async () => {
      const title = await box(page, 'tr.line .title')
      const y = title.y + 6
      await drag(page, [title.x + 1, y], [title.x + Math.min(title.width, 150) - 1, y])
      const selected = await page.evaluate('String(getSelection())')
      const text = await page.evaluate("document.querySelector('tr.line .title').textContent")
      if (selected.length < 8 || !text.includes(selected.trim()))
        throw new Error(`selected "${selected}" of "${text}"`)
      if (await page.evaluate("!!document.querySelector('tr.line[aria-selected=true]')"))
        throw new Error('selecting text opened the line')
      await page.evaluate('getSelection().removeAllRanges()')
    })

    await suite.step(`${width} px: a click opens the details, and they are copied`, async () => {
      const title = await box(page, 'tr.line .title')
      await mouse(page, 'mousePressed', title.x + 20, title.y + 6)
      await mouse(page, 'mouseReleased', title.x + 20, title.y + 6)
      await page.waitForExpression("!!document.querySelector('.wd-panel .detail')", 'the details')
      // What the page puts on the clipboard, without reading the clipboard of the system.
      await page.evaluate(`(() => {
        window.__copied = []
        navigator.clipboard.writeText = async text => { window.__copied.push(text) }
      })()`)
      await page.evaluate("document.querySelector('.wd-panel .detail .wd-copy').click()")
      const [copied] = await page.waitForExpression(
        'window.__copied.length > 0 && window.__copied',
        'the details on the clipboard',
      )
      const text = await page.evaluate("document.querySelector('tr.line .title').textContent")
      if (!copied.includes(text)) throw new Error(`copied "${copied}", without "${text}"`)
    })

    await suite.step(`${width} px: the divider follows the mouse and the keyboard`, async () => {
      const size = async () => {
        const { width: w, height: h } = await box(page, '.split-rest')
        return width >= 640 ? w : h
      }
      const grip = await box(page, '.split-grip')
      const from = [grip.x + grip.width / 2, grip.y + grip.height / 2]
      const before = await size()
      const to = width >= 640 ? [from[0] - 100, from[1]] : [from[0], from[1] - 60]
      await drag(page, from, to)
      const moved = await page.waitFor(async () => {
        const now = await size()
        return now > before + 40 && now
      }, 'the details to grow with the divider')
      await page.evaluate("document.querySelector('.split-grip').focus()")
      for (const type of ['keyDown', 'keyUp'])
        await page.send('Input.dispatchKeyEvent', {
          type,
          key: 'ArrowRight',
          code: 'ArrowRight',
          windowsVirtualKeyCode: 39,
        })
      await page.waitFor(async () => (await size()) < moved, 'an arrow key to move the divider')
    })

    await suite.step(`${width} px: no tab overlaps or cuts off its content`, async () => {
      for (const tab of TABS) {
        if (tab === 'Activity') await showActivity(page)
        else if (!(await clickTab(page, tab))) throw new Error(`no ${tab} tab`)
        // The panes measure their room before they settle.
        await sleep(100)
        const problems = await layoutProblems(page)
        if (problems.length > 0) throw new Error(`${tab}: ${problems.join('; ')}`)
      }
    })

    await suite.step(`${width} px: the page reported no uncaught errors`, async () => {
      page.expectNoErrors('the demo page')
    })
    await page.close()
  }
})
