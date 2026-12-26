// `wear dev --target watchos --device` in the page, with a scripted watch and
// scripted tools in place of Xcode's: the steps while the app is built and
// copied, the row with Try again when the connection drops during the copy,
// the watch shown by itself once the app is ready, and the row that starts the
// app again when it ended. No Xcode and no watch take part.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { devicePayload } from './lib/device-client.mjs'
import { createProject } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import {
  chosenTarget,
  clickByText,
  clickToolbar,
  pageStatus,
  previewTitle,
} from './lib/inspector.mjs'

const require = createRequire(import.meta.url)
const { startDevTarget } = require('../packages/cli/dist/commands/dev-target.js')

const MIRROR = '.wear-stage .wear-watch:not([hidden])'
const WATCHES = JSON.stringify({
  result: {
    devices: [
      {
        identifier: 'WATCH-1',
        connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
        deviceProperties: {
          name: 'Scripted watch',
          developerModeStatus: 'enabled',
          osVersionNumber: '27.2',
        },
        hardwareProperties: { platform: 'watchOS', reality: 'physical', udid: 'UDID-1' },
      },
    ],
  },
})

/** The console of the app on the watch: what it prints, and how it ends. */
class Console {
  lines = []
  exits = []
  onLine(listener) {
    this.lines.push(listener)
  }
  onExit(listener) {
    this.exits.push(listener)
  }
  say(text) {
    for (const listener of this.lines) listener(text)
  }
  end(code) {
    for (const listener of this.exits.splice(0)) listener({ code })
  }
  kill() {
    this.end(null)
  }
}

await runSuite('the app on its way to the watch, in the page', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  fs.mkdirSync(path.join(project.dir, 'platforms/watchos'), { recursive: true })
  const configFile = path.join(project.dir, 'wear.config.json')
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
  fs.writeFileSync(
    configFile,
    JSON.stringify({ ...config, watchos: { ...config.watchos, teamId: 'ABCDE12345' } }),
  )

  // Each step of the run waits until the check lets it end.
  const waiting = []
  const consoles = []
  let url
  const output = []
  const log = line => {
    output.push(line)
    url ??= /^wear dev: (http:\S+)/.exec(line)?.[1]
  }
  const started = startDevTarget(
    project.dir,
    { target: 'watchos', device: true, server: { port: 0 } },
    {
      hostPlatform: 'darwin',
      checker: () => true,
      freeDiskGb: () => 100,
      sleep: async () => undefined,
      sync: () => [],
      log,
      capture: async (_command, args) => ({
        code: 0,
        stdout: args.includes('list') ? WATCHES : '',
      }),
      runner: (command, args) =>
        command === 'xcodegen'
          ? Promise.resolve({ code: 0 })
          : new Promise(resolve => waiting.push({ args, end: resolve })),
      spawnStream: () => {
        const app = new Console()
        consoles.push(app)
        return app
      },
    },
  )
  suite.cleanup(async () => {
    for (const step of waiting.splice(0)) step.end({ code: 0 })
    await (await started).close()
  })
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage()
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('target-run-failure')}\n# terminal output:\n${output.join('\n')}`,
  )

  const steps = () =>
    page.evaluate(
      `(() => { const l = document.querySelector('.wear-steps'); return l && !l.hidden ? [...l.querySelectorAll('strong')].map(e => e.textContent).join(' ') : '' })()`,
    )
  const alert = () =>
    page.evaluate(
      `(() => { const r = document.querySelector('.wear-run-alert'); return r && !r.hidden ? r.innerText.replace(/\\s+/g, ' ').trim() : '' })()`,
    )
  const waitSteps = wanted =>
    page.waitFor(async () => (await steps()) === wanted, `the steps to read "${wanted}"`)
  const waitStatus = wanted =>
    page.waitFor(async () => (await pageStatus(page)) === wanted, `the bar to say "${wanted}"`)
  const finish = async (part, result) => {
    await page.waitFor(() => waiting.length > 0, `the ${part} step to run`)
    if (!waiting[0].args.includes(part)) throw new Error(`the step is ${waiting[0].args.join(' ')}`)
    waiting.shift().end(result)
  }
  const lost = {
    code: 1,
    output:
      'ERROR: The device disconnected immediately after connecting. (com.apple.dt.CoreDeviceError error 4000 (0xFA0))\n',
  }
  const refused = {
    code: 1,
    output:
      'ERROR: Failed to install the app on the device. (com.apple.dt.CoreDeviceError error 3002 (0xBBA))\n' +
      '       There is no space left on the device.\n       DeviceIdentifier = WATCH-1\n',
  }
  const ready = app => {
    app.say('@@wear-devtools-ready scripted')
    app.say(
      `@@wear-devtools ${JSON.stringify([
        { type: 'hello', at: 1, protocolVersion: 1, schemaVersion: 1, platform: 'watchos' },
        { type: 'render', at: 2, payload: devicePayload },
      ])}`,
    )
  }

  await suite.step('the page shows the build, beside the copy that runs in it', async () => {
    await page.waitFor(() => url !== undefined, 'the page address')
    await page.navigate(url)
    await waitSteps('Now Next Next')
    await waitStatus('Building the app')
    await page.waitFor(async () => (await previewTitle(page)) === 'Workouts', 'the copy')
    if ((await alert()) !== '') throw new Error(`the page warns: ${await alert()}`)
  })

  await suite.step('the copy to the watch is the next step, also while it is retried', async () => {
    await finish('build', { code: 0 })
    await waitSteps('Done Now Next')
    await waitStatus('Copying to the watch')
    await finish('install', lost)
    await page.waitForExpression(
      "document.querySelector('.wear-steps').textContent.includes('trying again')",
      'the step to say that it is tried again',
    )
  })

  await suite.step('a connection that stays lost gives a row with Try again', async () => {
    await finish('install', lost)
    await finish('install', lost)
    await waitStatus('Not connected')
    await waitSteps('Done Stopped Next')
    const text = await alert()
    if (!/dropped while the app was being copied\. Unlock the watch .* Try again$/.test(text))
      throw new Error(`the row says: ${text}`)
    await page.screenshot('target-run-stopped')
  })

  await suite.step('a copy that fails for another reason gives the reason', async () => {
    if (!(await clickByText(page, '.wear-run-alert button', '^Try again$')))
      throw new Error('no Try again button')
    await waitStatus('Copying to the watch')
    await finish('install', refused)
    await waitStatus('Not connected')
    const text = await alert()
    const wanted =
      'The app could not be copied to the watch. Failed to install the app on the device. ' +
      'There is no space left on the device. The app was built and is ready to copy. Try again'
    if (text !== wanted) throw new Error(`the row says: ${text}`)
  })

  await suite.step('Try again copies the app that was built, and starts it', async () => {
    if (!(await clickByText(page, '.wear-run-alert button', '^Try again$')))
      throw new Error('no Try again button')
    await waitStatus('Copying to the watch')
    if ((await alert()) !== '') throw new Error('the row is still there')
    await finish('install', { code: 0 })
    await waitStatus('Starting on the watch')
    if ((await chosenTarget(page)) === 'Scripted watch')
      throw new Error('the page shows the watch before the app on it has started')
  })

  await suite.step('the watch is shown by itself once the app is ready', async () => {
    await page.waitFor(() => consoles.length === 1, 'the app to be started')
    ready(consoles[0])
    await waitStatus('Live from your watch')
    await page.waitFor(
      async () => (await previewTitle(page, MIRROR)) === 'Scripted screen',
      'the screen of the watch',
    )
    if ((await steps()) !== '') throw new Error('the steps are still shown')
  })

  await suite.step('an app that ends says so, and Start the app brings it back', async () => {
    consoles[0].end(1)
    await waitStatus('Not connected')
    if (!/The app on the watch ended, or the connection/.test(await alert()))
      throw new Error(`the row says: ${await alert()}`)
    if ((await previewTitle(page, MIRROR)) !== 'Scripted screen')
      throw new Error('the last screen of the watch is gone')
    if (!(await clickByText(page, '.wear-run-alert button', '^Start the app$')))
      throw new Error('no Start the app button')
    await page.waitFor(() => consoles.length === 2, 'the app to be started again')
    ready(consoles[1])
    await waitStatus('Live from your watch')
  })

  await suite.step('Reload app starts the app on the watch again, not the page', async () => {
    await page.evaluate('globalThis.__samePage = true')
    if (!(await clickToolbar(page, 'Reload app'))) throw new Error('no Reload app button')
    await page.waitFor(() => consoles.length === 3, 'the app to be started again')
    ready(consoles[2])
    await waitStatus('Live from your watch')
    if ((await page.evaluate('globalThis.__samePage')) !== true)
      throw new Error('the page was loaded again')
  })

  await suite.step('the page reported no uncaught errors', async () => {
    page.expectNoErrors('the dev page')
  })
})
