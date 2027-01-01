// The documentation site as it is built (`pnpm docs:build`), served as a host
// serves it: the look and the choices a visitor keeps, the example that runs on
// the home page, copying, the search from the keyboard, the menus, and every
// page at several widths without sideways scrolling.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { repoRoot, sleep } from './lib/env.mjs'
import { startStaticServer } from './lib/static-server.mjs'
import { runSuite } from './lib/suite.mjs'

const WIDTHS = [320, 390, 720, 1120, 1360]
const MAC = process.platform === 'darwin'
// Everything is on this computer, so a wait that is longer has failed.
const SOON = { timeout: 4000, interval: 50 }

const buildSite = out => {
  const cli = path.join(repoRoot, 'node_modules/vitepress/bin/vitepress.js')
  const run = spawnSync(process.execPath, [cli, 'build', 'docs', '--outDir', out], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  if (run.status !== 0) throw new Error(`the site did not build:\n${run.stdout}${run.stderr}`)
}

const equal = (seen, wanted, what) => {
  if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
    throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`)
  }
}

await runSuite('documentation site', async suite => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-site-'))
  suite.cleanup(() => fs.rmSync(out, { recursive: true, force: true }))
  buildSite(out)
  const server = await startStaticServer({ root: out, cleanUrls: true })
  suite.cleanup(() => server.close())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: 'about:blank', width: 1360, height: 860 })
  suite.onFailure(async () => `screenshot: ${await page.screenshot('docs-site')}`)

  // Every address a page asks for; a visit must reach no other host.
  const asked = new Set()
  page.on(message => {
    if (message.method === 'Network.requestWillBeSent') asked.add(message.params.request.url)
  })
  await browser.send('Browser.grantPermissions', {
    origin: server.origin,
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
  })
  // A computer that prefers light: the site is dark all the same.
  const media = features => page.send('Emulation.setEmulatedMedia', { features })
  await media([{ name: 'prefers-color-scheme', value: 'light' }])

  const size = (width, height = 860) =>
    page.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })
  /** The page is ready when its scripts have taken over. */
  const ready = () =>
    page.waitForExpression(
      `document.readyState === 'complete' && !!document.querySelector('#app')?.__vue_app__`,
      'the page to be ready',
    )
  const open = async address => {
    await page.navigate(server.origin + address)
    await ready()
  }
  const text = selector =>
    page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim()`)
  const shows = (expression, wanted, what) =>
    page.waitFor(
      async () => {
        const seen = await page.evaluate(expression)
        equal(seen, wanted, what)
        return true
      },
      what,
      SOON,
    )

  /** The middle of an element once it has stopped moving, scrolled into view. */
  const place = async expression => {
    await page.waitForExpression(`!!(${expression})`, expression)
    await page.evaluate(`(${expression}).scrollIntoView({ block: 'nearest', behavior: 'instant' })`)
    const read = () =>
      page.evaluate(
        `(() => { const b = (${expression}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2] })()`,
      )
    let last = await read()
    return page.waitFor(async () => {
      const now = await read()
      const still = now[0] === last[0] && now[1] === last[1]
      last = now
      return still && now
    }, `${expression} to stand still`)
  }
  const mouse = (type, [x, y], more = {}) =>
    page.send('Input.dispatchMouseEvent', { type, x, y, ...more })
  const click = async expression => {
    const at = await place(expression)
    await mouse('mouseMoved', at)
    await mouse('mousePressed', at, { button: 'left', clickCount: 1 })
    await mouse('mouseReleased', at, { button: 'left', clickCount: 1 })
  }
  const one = selector => `document.querySelector(${JSON.stringify(selector)})`
  const CODES = { Enter: 13, Escape: 27, ArrowDown: 40, k: 75 }
  const key = async (name, modifiers = 0) => {
    const event = { key: name, code: name, windowsVirtualKeyCode: CODES[name], modifiers }
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event })
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }
  const type = value => page.send('Input.insertText', { text: value })
  const clipboard = () => page.evaluate('navigator.clipboard.readText()')
  const isDark = `document.documentElement.classList.contains('dark')`

  await suite.step('a first visit is dark, and a look that was chosen is kept', async () => {
    await open('/')
    equal(await page.evaluate(isDark), true, 'dark on a first visit')
    await click(one('.look'))
    await shows(isDark, false, 'dark after the switch')
    await page.reload()
    await ready()
    equal(await page.evaluate(isDark), false, 'dark after a reload')
    await click(one('.look'))
    await shows(isDark, true, 'dark after switching back')
  })

  await suite.step('the example runs: a tap on one watch reaches both', async () => {
    const labels = `[...document.querySelectorAll('.live')].map(e => /(\\d) of 8/.exec(e.textContent)?.[1])`
    await shows(labels, ['3', '3'], 'cups on the watches')
    const add = `[...document.querySelectorAll('[data-on=wearos] .live button')].find(b => b.textContent.includes('Add a cup'))`
    await click(add)
    await shows(labels, ['4', '4'], 'cups after a tap')
    await shows(`document.querySelector('.status').textContent.trim()`, 'Tapped: 4 of 8', 'status')
    await shows(
      `[...document.querySelectorAll('.events li')].slice(0, 2).map(e => e.textContent.trim())`,
      ['renderhome, 4 of 8', 'tapAdd a cup'],
      'the events',
    )
    const lit = `document.querySelector('.dial .lit path').getAttribute('stroke-dasharray').split('0.07 ').length - 1`
    await shows(lit, 30, 'marks lit for 4 of 8')
  })

  await suite.step('the ring turns to its new value, and jumps with reduced motion', async () => {
    const add = `[...document.querySelectorAll('[data-on=wearos] .live button')].find(b => b.textContent.includes('Add a cup'))`
    /** How many lengths each ring has between `from` and `to` in the second after a tap. */
    const between = async (from, to) => {
      await page.evaluate(`{
        const seen = [new Set(), new Set()], end = performance.now() + 1000
        const read = () => {
          document.querySelectorAll('.live .wear-ring-value').forEach((ring, i) => seen[i].add(parseFloat(getComputedStyle(ring).strokeDasharray)))
          if (performance.now() < end) requestAnimationFrame(read)
          else window.ringSeen = seen.map(each => [...each])
        }
        window.ringSeen = undefined
        read()
      }`)
      await click(add)
      await page.waitForExpression('!!window.ringSeen', 'the second after the tap')
      const seen = await page.evaluate('window.ringSeen')
      equal(
        seen.map(each => each.at(-1)),
        [to, to],
        'the rings at the end',
      )
      return seen.map(each => each.filter(value => value > from && value < to).length)
    }
    const turned = await between(50, 62.5)
    if (turned.some(count => count < 3)) throw new Error(`lengths on the way: ${turned}`)
    await media([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    equal(await between(62.5, 75), [0, 0], 'lengths on the way with reduced motion')
    await media([{ name: 'prefers-color-scheme', value: 'light' }])
  })

  await suite.step('the example is still there after a visit to another page', async () => {
    await click(one('.cards a'))
    await shows('location.pathname', '/guide/getting-started', 'the address')
    await click(one('.logo'))
    await shows(
      `[...document.querySelectorAll('.live')].map(e => /(\\d) of 8/.exec(e.textContent)?.[1])`,
      ['6', '6'],
      'cups after coming back',
    )
  })

  await suite.step('the copy button takes the file on show, with a label and a mark', async () => {
    await click(`document.querySelectorAll('[role=tab]')[2]`)
    const copy = '.editor > .bar .copy'
    const at = await place(one(copy))
    await mouse('mouseMoved', [at[0], at[1] + 200])
    await mouse('mouseMoved', at)
    await shows(`document.querySelector('.tip.on')?.textContent`, 'Copy', 'the label')
    await click(one(copy))
    await shows(`document.querySelector('.tip.on')?.textContent`, 'Copied', 'the label after')
    const file = fs.readFileSync(path.join(repoRoot, 'docs/example/wear.config.json'), 'utf8')
    equal(await clipboard(), file.trimEnd(), 'the clipboard')
    await shows(`${one(copy)}.classList.contains('done')`, false, 'the mark goes away')
  })

  await suite.step('the package manager is chosen once for every page', async () => {
    await click(one('.hero [data-choose="pm:pnpm"]'))
    await click(one('.hero .copy'))
    await page.waitFor(async () => (await clipboard()) === 'pnpm create wear my-app', 'copied')
    await open('/guide/getting-started')
    const shown = `[...document.querySelectorAll('.box [data-for]')].filter(e => e.offsetParent).map(e => e.dataset.for)`
    equal([...new Set(await page.evaluate(shown))], ['pnpm'], 'the commands on show')
    equal(await text('.box [aria-pressed=true]'), 'pnpm', 'the pressed tab')
    await click(one('.box [data-choose="pm:npm"]'))
    equal([...new Set(await page.evaluate(shown))], ['npm'], 'the commands after a change')
  })

  await suite.step('the search works from the keyboard', async () => {
    await key('k', MAC ? 4 : 2)
    await page.waitForExpression(`document.activeElement?.matches('.ask input')`, 'the field')
    await type('network policy')
    await shows(
      `document.querySelector('.hits .at')?.textContent.includes('Network policy')`,
      true,
      'first',
    )
    await key('ArrowDown')
    await shows(
      `[...document.querySelectorAll('.hits a')].findIndex(e => e.matches('.at'))`,
      1,
      'at',
    )
    await key('Escape')
    await shows(`document.querySelector('.search') === null`, true, 'closed')
    await key('k', MAC ? 4 : 2)
    await page.waitForExpression(`document.activeElement?.matches('.ask input')`, 'the field')
    await type('network policy')
    await shows(
      `document.querySelector('.hits .at')?.textContent.includes('Network policy')`,
      true,
      'first',
    )
    await key('Enter')
    await shows(
      'location.pathname + location.hash',
      '/guide/configuration#network-policy',
      'address',
    )
    await shows(
      `Math.abs(${one('#network-policy')}.getBoundingClientRect().top - 88) < 12`,
      true,
      'heading in view',
    )
  })

  await suite.step('the menu folds, and the outline follows the reader', async () => {
    await open('/guide/configuration')
    equal(await text('.read .side [aria-current]'), 'Configuration', 'the page in the menu')
    const ship = `[...document.querySelectorAll('.read .group > button')].find(b => b.textContent.trim() === 'Ship')`
    equal(await page.evaluate(`${ship}.getAttribute('aria-expanded')`), 'false', 'Ship at first')
    await click(ship)
    await shows(`${ship}.getAttribute('aria-expanded')`, 'true', 'Ship after a click')
    await click(
      `[...document.querySelectorAll('.outline a')].find(a => a.textContent === 'Network policy')`,
    )
    await shows(`${one('.outline [aria-current]')}?.textContent`, 'Network policy', 'the outline')
  })

  await suite.step('a page is copied as its Markdown', async () => {
    await page.evaluate('scrollTo(0, 0)')
    await click(one('.page-source'))
    const source = fs.readFileSync(path.join(repoRoot, 'docs/guide/configuration.md'), 'utf8')
    await page.waitFor(async () => (await clipboard()) === source, 'the page on the clipboard')
  })

  await suite.step('on a phone the menu slides in, leads on, and goes away', async () => {
    await size(390, 844)
    await click(one('.burger'))
    await shows(`${one('.drawer')}.open`, true, 'the menu')
    // The page to open is in a group that is folded on this page.
    await click(
      `[...document.querySelectorAll('.drawer .group > button')].find(b => b.textContent.trim() === 'Tools')`,
    )
    await click(
      `[...document.querySelectorAll('.drawer a')].find(a => a.textContent === 'Testing')`,
    )
    await shows('location.pathname', '/guide/testing', 'the address')
    await shows(`${one('.drawer')}.open`, false, 'the menu after a choice')
  })

  await suite.step(
    `no page scrolls sideways from ${WIDTHS[0]} to ${WIDTHS.at(-1)} px`,
    async () => {
      const pages = fs
        .readdirSync(out, { recursive: true })
        .filter(file => file.endsWith('.html'))
        .map(
          file =>
            `/${file
              .split(path.sep)
              .join('/')
              .replace(/(^|\/)index\.html$|\.html$/, '$1')}`,
        )
      if (pages.length < 30) throw new Error(`only ${pages.length} pages`)
      const wide = []
      for (const address of pages) {
        await open(address)
        for (const width of WIDTHS) {
          await size(width)
          const over = await page.evaluate('document.documentElement.scrollWidth - innerWidth')
          if (over > 0) wide.push(`${address} at ${width}: ${over} px`)
        }
      }
      equal(wide, [], 'pages that are too wide')
    },
  )

  await suite.step('nothing was asked of another host, and no page reported an error', async () => {
    await sleep(100)
    const others = [...asked].filter(
      url => !url.startsWith(server.origin) && !/^(data|blob):/.test(url),
    )
    equal(others, [], 'other hosts')
    page.expectNoErrors('the site')
  })
})
