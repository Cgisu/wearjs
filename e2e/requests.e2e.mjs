// The app's fetch calls in the preview: the network policy of the project
// applied as a shell applies it, and the calls listed in the Requests panel.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { clickByText, clickPreview, clickTab, previewText, tabNames } from './lib/inspector.mjs'

/** An app that shows what its last fetch settled with. */
const app = origin => `import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'

const app = defineApp({
  state: { result: 'none' },
  screens: {
    home: ({ state, set }) => {
      const load = url =>
        fetch(url, { headers: { Authorization: 'Bearer e2e-secret' } }).then(
          response =>
            response.json().then(data => {
              console.log('loaded ' + data.items.length + ' items')
              set({ result: response.status + ' ' + data.items.length })
            }),
          error => set({ result: 'rejected: ' + error.message }),
        )
      return WScreen({
        title: 'Requests',
        body: [
          WText('result ' + state.result),
          WButton({ label: 'Load', onTap: () => load(${JSON.stringify(`${origin}/items?page=2`)}) }),
          WButton({ label: 'Blocked', onTap: () => load('https://not-listed.example/items') }),
        ],
      })
    },
  },
})

app.start()
`

await runSuite('requests in the preview', async suite => {
  // A server on the loopback interface, which a debug build reaches over plain HTTP.
  const api = http.createServer((req, res) => {
    res.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization',
    })
    res.end(req.method === 'OPTIONS' ? '' : JSON.stringify({ items: [1, 2, 3] }))
  })
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve))
  suite.cleanup(
    () =>
      new Promise(resolve => {
        api.close(() => resolve())
        api.closeAllConnections()
      }),
  )
  const origin = `http://localhost:${api.address().port}`

  const project = createProject()
  suite.cleanup(() => project.remove())
  project.edit(() => app(origin))
  const configFile = path.join(project.dir, 'wear.config.json')
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
  fs.writeFileSync(
    configFile,
    JSON.stringify({ ...config, network: { allow: ['api.example.com'] } }, null, 2),
  )
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('requests-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const result = async () => /result (.*?)(?: Load|$)/.exec(await previewText(page))?.[1] ?? ''
  const tap = async (label, expected) => {
    if (!(await clickPreview(page, `^${label}$`))) throw new Error(`no ${label} button`)
    await page.waitFor(
      async () => (await result()) === expected,
      `the preview to show "result ${expected}"`,
    )
  }
  /** Each row of the Requests panel as `<request> | <status> | <kind>`. */
  const rows = () =>
    page.evaluate(
      `[...document.querySelectorAll('.wd-panel table.list tbody tr')].map(r => [r.querySelector('.name'), r.querySelector('.wd-pill'), r.querySelector('.code')].map(e => (e ? e.textContent.replace(/\\s+/g, ' ').trim() : '')).join(' | '))`,
    )

  await suite.step('an allowed call reaches the server and the app reads the answer', async () => {
    await page.waitFor(async () => (await result()) === 'none', 'the app to render')
    await tap('Load', '200 3')
    // The page sends the app's console output to the dev server with its own fetch.
    await dev.waitForOutput('\\[app\\] loaded 3 items', 'the console line in the terminal')
  })

  await suite.step(
    'a host network.allow does not list is refused with the shells’ message',
    async () => {
      await tap(
        'Blocked',
        'rejected: blocked by network policy: host not-listed.example is not in network.allow',
      )
    },
  )

  await suite.step(
    'the Requests panel lists the allowed call and the refused one with its reason',
    async () => {
      const tabs = await tabNames(page)
      if (!tabs.some(tab => tab.startsWith('Requests')))
        throw new Error(`no Requests tab among ${tabs.join(', ')}`)
      if (!(await clickTab(page, 'Requests'))) throw new Error('could not open the Requests tab')
      await page.waitFor(async () => (await rows()).length === 2, 'two rows in the Requests panel')
      const [refused, loaded] = await rows()
      const host = new URL(origin).host
      if (loaded !== `GET ${host}/items | 200 | `)
        throw new Error(`the allowed call is not listed with its status: ${loaded}`)
      if (refused !== 'GET not-listed.example/items | refused | BLOCKED')
        throw new Error(`the refused call is not listed as refused: ${refused}`)
      // The page's own requests to the dev server (logs, source positions) are not the app's.
      if ((await rows()).some(row => row.includes('__wear')))
        throw new Error('a request of the page is listed as one of the app')
    },
  )

  await suite.step(
    'the details of the refusal give the policy’s reason, credentials redacted',
    async () => {
      if (!(await clickByText(page, '.wd-panel table.list button.pick', 'not-listed\\.example')))
        throw new Error('no row button for the refused call')
      const details = () =>
        page.evaluate(
          `(document.querySelector('.wd-panel .detail')?.innerText ?? '').replace(/\\s+/g, ' ')`,
        )
      await page.waitFor(
        async () => (await details()).includes('Refused by the network policy'),
        'the details of the refused call',
      )
      const text = await details()
      if (!text.includes('host not-listed.example is not in network.allow'))
        throw new Error(`the details do not give the reason: ${text.slice(0, 300)}`)
      if (text.includes('e2e-secret')) throw new Error('the Authorization header is shown')
      if (!text.includes('[redacted]'))
        throw new Error(`the header is not redacted: ${text.slice(0, 300)}`)
    },
  )

  await suite.step('no page errors', async () => {
    page.expectNoErrors()
  })
})
