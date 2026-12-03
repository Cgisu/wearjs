// The images of the root README: Tempo (examples/tempo) in the browser
// preview, each key screen in the Apple Watch and the Wear OS skin side by
// side on a dark ground, at twice the device pixel ratio, cropped to the two
// watches. `pnpm readme:screenshots` after `pnpm build`. Not one of the
// checks (`run.mjs` collects `*.e2e.mjs` only).
//
// The app is driven the way a developer drives it in `wear dev`: taps in the
// preview, and the inspector's commands through the page's developer-tools
// hook (`emitPluginEvent` for heart rate and step samples, `patchStore` to
// move the clock of a run or a breathing session forward).
//
// Writes docs/assets/screenshots/tempo-{hero,today,plan,breathe,settings}.png;
// the hero is the Run screen
// and fails when an image is larger than MAX_BYTES.
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { repoRoot, sleep } from './lib/env.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { clickPreview, clickToolbar, emulateScheme, previewTitle } from './lib/inspector.mjs'

const outDir = path.join(repoRoot, 'docs/assets/screenshots')
const VIEWPORT = { width: 1000, height: 760 }
const SCALE = 2
const MAX_BYTES = 150 * 1024
/** Room around the watches for their frames and shadows, in CSS pixels. */
const MARGIN = 28
const GROUND = '#0b0d0c'

/** Hide everything but the watches, on one dark ground. */
const CLEAN_CSS = `
  .wear-toolbar, .wear-panel-root, .wear-console, .wear-watch-caption { display: none !important; }
  html, body, .wear-page, .wear-main, .wear-stage { background: ${GROUND} !important; }
  .wear-stage { gap: 40px !important; padding: 40px !important; }
  .wear-highlight, .wear-pick-hover { outline: none !important; }
`

/** Width and height from a PNG's header; throws when the file is not a PNG. */
const pngSize = file => {
  const bytes = fs.readFileSync(file)
  if (bytes.toString('latin1', 1, 4) !== 'PNG' || bytes.toString('latin1', 12, 16) !== 'IHDR')
    throw new Error(`${file} is not a PNG`)
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

await runSuite('README screenshots', async suite => {
  const project = createProject({ example: 'tempo' })
  suite.cleanup(() => project.remove())
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage(VIEWPORT)
  await page.send('Emulation.setDeviceMetricsOverride', {
    ...VIEWPORT,
    deviceScaleFactor: SCALE,
    mobile: false,
  })
  await emulateScheme(page, 'dark')
  suite.onFailure(async () => {
    const shot = await page.screenshot('readme-screenshots-failure')
    return `screenshot: ${shot}\n# terminal output of wear dev:\n${dev.output}`
  })

  /** Send a command of the developer-tools protocol to the app, as the inspector does. */
  const command = value =>
    page.evaluate(`globalThis.__WEAR_DEVTOOLS__.send(${JSON.stringify(value)})`)
  const sample = (metric, value) =>
    command({
      type: 'emitPluginEvent',
      plugin: 'Health',
      event: 'sample',
      data: { metric, value, timestamp: Date.now() },
    })
  const tap = async (pattern, what) => {
    if (!(await clickPreview(page, pattern))) throw new Error(`no ${what} in the preview`)
  }
  const screen = title =>
    page.waitFor(async () => (await previewTitle(page)) === title, `the ${title} screen`)
  /** Text of both frames, squashed. */
  const shown = () =>
    page.evaluate(
      `[...document.querySelectorAll('.wear-watch:not([hidden])')].map(w => w.innerText.replace(/\\s+/g, ' ')).join(' | ')`,
    )
  const showing = (pattern, what) =>
    page.waitFor(async () => new RegExp(pattern).test(await shown()), what)

  /**
   * Show the top of each screen. Every image shows a screen as it opens: a
   * scrolled screen puts content under the preview's back button.
   */
  const showTop = () =>
    page.evaluate(
      "document.querySelectorAll('.wear-watch:not([hidden]) .wear-screen').forEach(s => { s.scrollTop = 0 })",
    )

  const written = []
  /** Capture the two watches, cropped, into docs/assets/screenshots/<name>.png. */
  const capture = async name => {
    // Two frames, so the last render and the scroll are drawn.
    await page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    const box = await page.evaluate(`(() => {
      const rects = [...document.querySelectorAll('.wear-watch:not([hidden]) .wear-device')].map(d => d.getBoundingClientRect())
      if (rects.length !== 2) return null
      const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top))
      const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom))
      return { left, top, right, bottom }
    })()`)
    if (!box) throw new Error('the preview does not show two watches')
    const clip = {
      x: Math.floor(box.left - MARGIN),
      y: Math.floor(box.top - MARGIN),
      width: Math.ceil(box.right - box.left + 2 * MARGIN),
      height: Math.ceil(box.bottom - box.top + 2 * MARGIN),
      scale: 1,
    }
    const { data } = await page.send('Page.captureScreenshot', {
      format: 'png',
      clip,
      captureBeyondViewport: false,
      optimizeForSpeed: false,
    })
    const file = path.join(outDir, `${name}.png`)
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    const size = pngSize(file)
    const bytes = fs.statSync(file).size
    if (size.width !== clip.width * SCALE || size.height !== clip.height * SCALE)
      throw new Error(`${name}.png is ${size.width} x ${size.height}, not at ${SCALE}x`)
    if (bytes > MAX_BYTES) throw new Error(`${name}.png is ${bytes} bytes, over ${MAX_BYTES}`)
    written.push(`${path.relative(repoRoot, file)} ${size.width} x ${size.height}, ${bytes} bytes`)
  }

  await suite.step('wear dev shows Tempo in both skins', async () => {
    await page.navigate(dev.url)
    await screen('Tempo')
    if (!(await clickToolbar(page, 'Compare'))) throw new Error('no Compare button')
    await page.waitForExpression(
      "document.querySelectorAll('.wear-watch:not([hidden]) .wear-device').length === 2",
      'two watches',
    )
    await page.evaluate(`(() => {
      const style = document.createElement('style')
      style.textContent = ${JSON.stringify(CLEAN_CSS)}
      document.head.appendChild(style)
    })()`)
    await page.waitForExpression('!!globalThis.__WEAR_DEVTOOLS__', 'the developer-tools hook')
  })

  await suite.step('a run in progress: step 2 of the easy run', async () => {
    await tap('^Easy run', 'Easy run row')
    await screen('Easy run')
    await showTop()
    await capture('tempo-plan')
    await tap('^Start', 'Start button')
    await screen('Run')
    // 8:36 into the run: the warm-up done, 3:36 of the 8-minute run, 4:24 left.
    const now = Date.now()
    await command({ type: 'patchStore', store: 'run', partial: { startedAt: now - 516000, now } })
    // 1509 steps at a 1 m stride in 8:36: a pace of 5:42 per kilometer.
    await sample('steps', 1509)
    await sample('heartRate', 148)
    await showing('148', 'the heart rate on the run screen')
    await showing('Step 2 of 5', 'the second step')
    // The README's alt text states these values; a run that slipped fails here.
    await showing('5:42', 'a pace of 5:42')
    await showing('4:24', '4:24 left in the step')
    await showTop()
    await capture('tempo-hero')
  })

  await suite.step('the run ends and Today shows the week', async () => {
    // Further on: 3.1 km in 17:40.
    await command({
      type: 'patchStore',
      store: 'run',
      partial: { startedAt: Date.now() - 1060000 },
    })
    await sample('steps', 3100)
    await tap('^End run', 'End run button')
    await screen('Done')
    await showing('Kept on this watch', 'the summary')
    await command({ type: 'back' })
    await screen('Tempo')
    await sample('heartRate', 64)
    await showing('62%', 'the week goal at 62 %')
    await showing('\\b64\\b', 'the heart rate on Today')
    await showTop()
    await capture('tempo-today')
  })

  await suite.step('a breathing session mid-phase', async () => {
    await tap('^Breathe', 'Breathe row')
    await screen('Breathe')
    await tap('^Begin', 'Begin button')
    await showing('\\bEnd\\b', 'the running session')
    // Halfway through the first breath in.
    await command({
      type: 'patchStore',
      store: 'breathe',
      partial: { startedAt: Date.now() - 2000 },
    })
    await sleep(300) // one tick of the exercise's clock (250 ms) draws the moved ring
    await showTop()
    await capture('tempo-breathe')
    await tap('^End$', 'End button')
    await command({ type: 'back' })
    await screen('Tempo')
  })

  await suite.step('Settings with the Coral accent', async () => {
    await tap('^Settings', 'Settings row')
    await screen('Settings')
    await tap('^Coral', 'Coral chip')
    await page.waitForExpression(
      "getComputedStyle(document.querySelector('.wear-watch .wear-device')).getPropertyValue('--wear-accent').trim().toLowerCase() === '#ff8c42'",
      'the Coral accent',
    )
    await showTop()
    await capture('tempo-settings')
  })

  await suite.step('no page reported an error', async () => {
    page.expectNoErrors('the dev page')
    for (const line of written) console.log(`# ${line}`)
  })
})
