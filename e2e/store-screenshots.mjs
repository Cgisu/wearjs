// Store images for the Chrome Web Store and the Visual Studio Code
// Marketplace, made with the browser-check harness so they can be redone after
// any change to the inspector: `pnpm store:screenshots` after `pnpm build`.
// Not one of the checks (`run.mjs` collects `*.e2e.mjs` only).
//
// It runs `wear dev` on a copy of examples/tempo and captures, at
// 1280 x 800 and in the light and the dark theme:
//   chrome/<theme>/   the extension's panel page (built output, served with its
//                     extension-page policy, `chrome.devtools` simulated)
//   dev-page/<theme>/ the wear dev page, the preview beside the inspector
// the views Activity (an error with its stack), Screen (a node selected), State
// (the run store's timeline), Simulate (the heart rate ramp running) and
// Performance; plus promo/small-promo-tile-440x280.png from
// packages/chrome-extension/store/promo-tile.html and the built icons.
// Everything goes to e2e/.store/, which git ignores.
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { e2eDir, repoRoot } from './lib/env.mjs'
import { extensionDir, openExtensionPanel, startExtensionServer } from './lib/extension-panel.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { startStaticServer } from './lib/static-server.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  clickByText,
  clickPreview,
  clickTab,
  clickTreeRow,
  emulateScheme,
  panelText,
  previewText,
  previewTitle,
  schemes,
  selectedRow,
  showActivity,
  showScreen,
  treeText,
} from './lib/inspector.mjs'

const outDir = path.join(e2eDir, '.store')
const SHOT = { width: 1280, height: 800 }
const TILE = { width: 440, height: 280 }
const VIEWS = ['activity', 'screen', 'state', 'simulate', 'performance']
const vscodeIcon = path.join(repoRoot, 'packages/vscode-extension/dist/icon.png')
const promoTemplate = path.join(repoRoot, 'packages/chrome-extension/store/promo-tile.html')

/** Width and height from a PNG's header; throws when the file is not a PNG. */
const pngSize = file => {
  const bytes = fs.readFileSync(file)
  if (bytes.toString('latin1', 1, 4) !== 'PNG' || bytes.toString('latin1', 12, 16) !== 'IHDR')
    throw new Error(`${file} is not a PNG`)
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

/** Capture the page as a PNG of exactly `size`, or fail. */
async function capture(page, file, size) {
  const { data } = await page.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 },
    captureBeyondViewport: false,
  })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
  const actual = pngSize(file)
  if (actual.width !== size.width || actual.height !== size.height)
    throw new Error(
      `${file} is ${actual.width} x ${actual.height}, not ${size.width} x ${size.height}`,
    )
  return file
}

await runSuite('store screenshots', async suite => {
  if (!fs.existsSync(vscodeIcon))
    throw new Error(
      'The VS Code extension is not built (no dist/icon.png). Run `pnpm build` first.',
    )
  fs.rmSync(outDir, { recursive: true, force: true })
  const written = []

  const project = createProject({ example: 'tempo' })
  suite.cleanup(() => project.remove())
  // A bug for the Console view, in the copy only: "History" opens the latest
  // run, which does not exist yet on a new watch.
  project.edit(source =>
    source.replace(
      "if (id === 'history') navigate('history')",
      "if (id === 'history') navigate('summary', { runId: history.getState().runs[0].id })",
    ),
  )
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const extensionServer = await startExtensionServer()
  suite.cleanup(() => extensionServer.close())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())

  const devPage = await browser.newPage(SHOT)
  await emulateScheme(devPage, 'light')
  const connection = await openExtensionPanel(browser, devPage, {
    origin: extensionServer.origin,
    themeName: 'default',
    ...SHOT,
  })
  const { panel } = connection
  suite.onFailure(async () => {
    const shots = [
      await devPage.screenshot('store-dev-page-failure'),
      await panel.screenshot('store-panel-failure'),
    ]
    return `screenshots: ${shots.join(', ')}\n# terminal output of wear dev:\n${dev.output}`
  })

  /** The two places the inspector runs, each with a way to switch its theme. */
  const targets = [
    {
      name: 'chrome',
      page: panel,
      theme: async scheme => {
        await connection.fireTheme(scheme === 'dark' ? 'dark' : 'default')
        await panel.waitForExpression(
          `document.documentElement.getAttribute('data-scheme') === '${scheme}' && document.querySelector('.wd-root')?.getAttribute('data-scheme') === '${scheme}'`,
          `the panel to turn ${scheme}`,
        )
      },
    },
    {
      name: 'dev-page',
      page: devPage,
      theme: async scheme => {
        await emulateScheme(devPage, scheme)
        await devPage.waitFor(
          async () => (await schemes(devPage)) === `${scheme}:normal/${scheme}:normal`,
          `the dev page to turn ${scheme}`,
        )
      },
    },
  ]

  /** Light, then dark, then back to light: one file per theme. */
  const both = async (target, index, view) => {
    for (const scheme of ['light', 'dark']) {
      await target.theme(scheme)
      // Let the theme's colours settle (transitions are off with reduced motion only).
      await target.page.evaluate(
        'new Promise(r => requestAnimationFrame(() => setTimeout(r, 300)))',
      )
      const file = path.join(
        outDir,
        target.name,
        scheme,
        `${String(index + 1).padStart(2, '0')}-${view}.png`,
      )
      written.push(await capture(target.page, file, SHOT))
    }
    await target.theme('light')
  }

  await suite.step('wear dev shows Tempo and the panel attaches', async () => {
    await devPage.navigate(dev.url)
    await devPage.waitFor(
      async () => (await previewTitle(devPage)) === 'Tempo',
      'the preview to show Tempo',
      { timeout: 30000 },
    )
    await connection.open()
    await connection.fireNavigated()
    await showScreen(panel)
    await panel.waitFor(
      async () => (await treeText(panel)).includes('Intervals'),
      'the panel tree to show the home screen',
      { timeout: 20000 },
    )
  })

  await suite.step('the History bug reports an error', async () => {
    if (!(await clickPreview(devPage, '^History'))) throw new Error('no History row in the preview')
    for (const target of targets) {
      await showActivity(target.page, 'Logs')
      await target.page.waitFor(
        async () => /TypeError/.test(await panelText(target.page)),
        `the ${target.name} Activity panel to list the TypeError`,
      )
    }
    await dev.waitForOutput('\\[app:error\\] .*TypeError', 'the error in the terminal')
  })

  await suite.step('a run of the Intervals plan starts', async () => {
    if (!(await clickPreview(devPage, '^Intervals')))
      throw new Error('no Intervals row in the preview')
    await devPage.waitFor(
      async () => (await previewTitle(devPage)) === 'Intervals',
      'the Intervals plan screen',
    )
    if (!(await clickPreview(devPage, '^Start'))) throw new Error('no Start button')
    await devPage.waitFor(
      // Labels are drawn upper case.
      async () => /heart rate/i.test(await previewText(devPage)),
      'the run screen with its heart rate metric',
    )
  })

  const runButton = label => `document.querySelector('.wd-panel button[aria-label="${label}"]')`

  for (const target of targets) {
    const { page } = target
    await suite.step(`${target.name}: Simulate with the heart rate ramp running`, async () => {
      // A background tab draws no frames; the one captured is in front.
      await page.send('Page.bringToFront')
      await clickTab(page, 'Simulate')
      await page.waitForExpression(`!!${runButton('Run Heart rate ramp')}`, 'the ramp preset')
      await page.evaluate(`${runButton('Run Heart rate ramp')}.click()`)
      await page.waitForExpression(
        `/^Sample ([5-9]|[12]\\d) of 31$/.test(document.querySelector('.wd-panel .preset-count')?.textContent.trim() ?? '')`,
        'the ramp to reach sample 5',
        { timeout: 20000 },
      )
      await both(target, VIEWS.indexOf('simulate'), 'simulate')
    })

    await suite.step(`${target.name}: Screen with the heart rate metric selected`, async () => {
      await clickTab(page, 'Screen')
      await page.waitFor(() => clickTreeRow(page, 'Heart rate'), 'the Heart rate row')
      await page.waitFor(
        async () => (await selectedRow(page)).includes('Heart rate'),
        'the Heart rate row to be selected',
      )
      await page.evaluate(
        "document.querySelector('[role=treeitem][aria-selected=true]')?.scrollIntoView({ block: 'center' })",
      )
      // The metric is below the fold of the watch screen: bring its outline into view.
      await devPage.waitForExpression(
        "!!document.querySelector('.wear-watch .wear-highlight')",
        'the outline of the selected node in the preview',
      )
      await devPage.evaluate(
        "document.querySelector('.wear-watch .wear-highlight').scrollIntoView({ block: 'center' })",
      )
      await both(target, VIEWS.indexOf('screen'), 'screen')
    })

    await suite.step(`${target.name}: State with the run store's timeline`, async () => {
      await clickTab(page, 'State')
      await page.waitFor(
        () => clickByText(page, '.scopes .wd-chip', '^run$'),
        'the run store among the state scopes',
      )
      await page.waitForExpression(
        "document.querySelectorAll('.timeline li').length >= 3",
        'three changes in the timeline of the run store',
      )
      await both(target, VIEWS.indexOf('state'), 'state')
    })

    await suite.step(`${target.name}: Activity with the error`, async () => {
      await showActivity(page, 'Logs')
      await page.waitFor(
        async () => /TypeError/.test(await panelText(page)),
        'the TypeError in the Activity list',
      )
      await both(target, VIEWS.indexOf('activity'), 'activity')
    })

    await suite.step(`${target.name}: Performance`, async () => {
      await clickTab(page, 'Performance')
      await page.waitFor(
        async () => /render/i.test(await panelText(page)),
        'the Performance figures',
      )
      await both(target, VIEWS.indexOf('performance'), 'performance')
      await clickTab(page, 'Screen')
    })
  }

  await suite.step('the small promo tile', async () => {
    const server = await startStaticServer({
      root: path.join(extensionDir, 'icons'),
      pages: { '/promo-tile.html': fs.readFileSync(promoTemplate, 'utf8') },
    })
    suite.cleanup(() => server.close())
    const tile = await browser.newPage(TILE)
    await tile.navigate(`${server.origin}/promo-tile.html`)
    await tile.waitForExpression(
      "document.readyState === 'complete' && document.querySelector('img').naturalWidth === 128",
      'the tile and its icon to load',
    )
    written.push(
      await capture(tile, path.join(outDir, 'promo', 'small-promo-tile-440x280.png'), TILE),
    )
  })

  await suite.step('the icons', async () => {
    const icons = path.join(outDir, 'icons')
    fs.mkdirSync(icons, { recursive: true })
    for (const size of [16, 32, 48, 128]) {
      const file = path.join(icons, `chrome-icon-${size}.png`)
      fs.copyFileSync(path.join(extensionDir, 'icons', `icon-${size}.png`), file)
      written.push(file)
    }
    const file = path.join(icons, 'vscode-icon-128.png')
    fs.copyFileSync(vscodeIcon, file)
    written.push(file)
  })

  await suite.step('no page reported an error other than the planted one', async () => {
    const unexpected = page =>
      page
        .takeErrors()
        .filter(error => !/TypeError: Cannot read properties of undefined/.test(error.text))
    const errors = [...unexpected(devPage), ...unexpected(panel)]
    if (errors.length > 0)
      throw new Error(`errors: ${errors.map(e => `[${e.source}] ${e.text}`).join(' ;; ')}`)
    for (const file of written) console.log(`# ${path.relative(repoRoot, file)}`)
  })
})
