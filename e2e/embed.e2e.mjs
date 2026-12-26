// `wear dev --embed`: an editor frames the page. A page on another site frames
// the dev page through the embed URL and it loads; without the token the
// server refuses the frame. Save in the frame downloads the file, or, once the
// framing page offers to save files, hands it to that page.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { allowDownloads, clickAsUser, sessionFiles, waitForDownload } from './lib/files.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { startStaticServer } from './lib/static-server.mjs'
import { runSuite } from './lib/suite.mjs'
import { previewTitle, schemes, showScreen, treeText } from './lib/inspector.mjs'

const framing = (src, script = '') =>
  `<!doctype html><meta charset="utf-8"><title>framing page</title><iframe id="frame" src="${src}" style="width:900px;height:700px;border:0"></iframe>${script}`

// Collects the downloads a page or frame begins (`Page.downloadWillBegin`).
const listenDownloads = began => message => {
  if (message.method === 'Page.downloadWillBegin') began.push(message.params.suggestedFilename)
}

// A host that saves files, as the editor's panel does: it offers saving to
// the frame's origin when the frame loads, takes a request only from the
// frame's window and origin, keeps it, and accepts and answers it.
const SAVING_HOST = `<script>
const frame = document.getElementById('frame')
const origin = new URL(frame.src).origin
window.received = []
frame.addEventListener('load', () => frame.contentWindow.postMessage({ type: 'wear-host-files', save: true }, origin))
window.addEventListener('message', event => {
  const data = event.data
  if (event.source !== frame.contentWindow || event.origin !== origin || !data || data.type !== 'wear-save-file') return
  window.received.push({ id: data.id, name: data.name, text: data.text })
  frame.contentWindow.postMessage({ type: 'wear-save-file-accepted', id: data.id }, origin)
  // An answer that comes long after the acceptance, as from a dialog left open.
  setTimeout(() => frame.contentWindow.postMessage({ type: 'wear-save-file-result', id: data.id, saved: true, message: 'Saved as host/' + data.name + '.' }, origin), 1500)
})
</script>`

await runSuite('embed mode', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  const dev = await startDev(project, ['--embed'])
  suite.cleanup(() => dev.stop())
  if (!dev.embedUrl) throw new Error(`wear dev --embed printed no embed line:\n${dev.output}`)
  const devOrigin = new URL(dev.url).origin
  const wrongUrl = `${dev.url}?embed=${'0'.repeat(48)}`
  const server = await startStaticServer({
    pages: {
      '/with-token': framing(dev.embedUrl),
      '/saving-host': framing(dev.embedUrl, SAVING_HOST),
      '/without-token': framing(dev.url),
      '/wrong-token': framing(wrongUrl),
    },
  })
  suite.cleanup(() => server.close())
  // `localhost` and `127.0.0.1` are different sites, the way an editor's webview is another origin.
  const framingOrigin = `http://localhost:${server.port}`
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-embed-'))
  suite.cleanup(() => fs.rmSync(downloads, { recursive: true, force: true }))
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  await allowDownloads(browser, downloads)
  const top = await browser.newPage({ width: 1000, height: 760 })
  suite.onFailure(async () => `screenshot: ${await top.screenshot('embed-failure')}`)

  /** Open a framing page and attach to the frame it loads. */
  const frameOf = async (route, frameUrl) => {
    await top.navigate(`${framingOrigin}${route}`)
    await top.waitForExpression("!!document.getElementById('frame')", 'the framing page to load')
    return browser.attachFrame(
      url => url === frameUrl,
      `the frame for ${frameUrl.replace(/\?.*/, '')}`,
    )
  }

  await suite.step('the embed URL carries a token and the page URL does not', async () => {
    if (!dev.embedUrl.startsWith(`${dev.url}?embed=`))
      throw new Error(`unexpected embed URL ${dev.embedUrl}`)
    if (new URL(dev.url).search !== '') throw new Error('the page URL carries a query')
  })

  // First, while no page is connected: an editor's command waits for the next page.
  await suite.step(
    'an editor shows a screen through the command route, also one sent before the page loads',
    async () => {
      const tools = /^tools: (http:\/\/\S+) ([0-9a-f]+)$/m.exec(dev.output)
      if (!tools) throw new Error(`wear dev --embed printed no tools line:\n${dev.output}`)
      const [, base, token] = tools
      const send = (command, headers = { origin: base }) =>
        fetch(`${base}/__wear/command?token=${token}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify(command),
        })
      const held = await send({ type: 'navigate', screenId: 'detail', params: { workout: 'swim' } })
      if (held.status !== 202) throw new Error(`a command without a page answered ${held.status}`)
      const frame = await frameOf('/with-token', dev.embedUrl)
      await frame.waitFor(
        async () => (await previewTitle(frame)) === 'Pool Swim',
        'the framed page to show the screen sent before it loaded',
      )
      const back = await send({ type: 'back' })
      if (back.status !== 204) throw new Error(`back to a connected page answered ${back.status}`)
      await frame.waitFor(
        async () => (await previewTitle(frame)) === 'Workouts',
        'the framed page to go back',
      )
      const shown = await send({
        type: 'navigate',
        screenId: 'detail',
        params: { workout: 'yoga' },
      })
      if (shown.status !== 204) throw new Error(`navigate answered ${shown.status}`)
      await frame.waitFor(
        async () => (await previewTitle(frame)) === 'Yoga',
        'the framed page to show the screen sent to it',
      )
      const refused = await send({ type: 'back' }, {})
      if (refused.status !== 403)
        throw new Error(`a command without Origin answered ${refused.status}`)
      await frame.detach()
    },
  )

  await suite.step(
    'the page loads in a frame on another origin through the embed URL',
    async () => {
      const frame = await frameOf('/with-token', dev.embedUrl)
      const origin = await frame.waitForExpression(
        'location.origin',
        'the frame to commit a document',
      )
      if (origin !== devOrigin)
        throw new Error(`the frame is on ${origin}, not the dev server ${devOrigin}`)
      if ((await top.evaluate('location.origin')) === origin)
        throw new Error('the framing page is on the same origin as the frame')
      await frame.waitFor(
        async () => (await previewTitle(frame)) === 'Workouts',
        'the framed page to render the app',
      )
      await showScreen(frame)
      await frame.waitFor(
        async () => (await treeText(frame)).includes('Outdoor Run'),
        'the framed inspector to show the render',
      )
      // An editor's webview posts its theme kind to the frame; the page and
      // the inspector follow it, high contrast included.
      for (const [kind, expected] of [
        ['vscode-high-contrast', 'dark:more/dark:more'],
        ['vscode-light', 'light:normal/light:normal'],
        ['vscode-high-contrast-light', 'light:more/light:more'],
        ['vscode-dark', 'dark:normal/dark:normal'],
      ]) {
        await top.evaluate(
          `document.getElementById('frame').contentWindow.postMessage({ type: 'wear-host-theme', theme: ${JSON.stringify(kind)} }, '*')`,
        )
        await frame.waitFor(
          async () => (await schemes(frame)) === expected,
          `the framed page to follow ${kind}`,
        )
      }
      await frame.detach()
    },
  )

  /** Save the session from the framed inspector: the bar's Save, then the form's. */
  const saveFromFrame = async frame => {
    await showScreen(frame)
    await frame.waitFor(
      async () => (await treeText(frame)).includes('Outdoor Run'),
      'the framed inspector to show the render',
    )
    if (!(await clickAsUser(frame, '.wd-bar button', '^Save$')))
      throw new Error('no Save button in the bar')
    await frame.waitForExpression("!!document.querySelector('.wd-save')", 'the save form')
    if (!(await clickAsUser(frame, '.wd-save button[type=submit]', '^Save$')))
      throw new Error('no Save button in the form')
  }
  const barText = frame =>
    frame.evaluate("(document.querySelector('.wd-root')?.innerText ?? '').replace(/\\s+/g, ' ')")

  await suite.step(
    'without a host that offers saving, Save in the frame downloads the file as before',
    async () => {
      const before = sessionFiles(downloads)
      const frame = await frameOf('/with-token', dev.embedUrl)
      await saveFromFrame(frame)
      await waitForDownload(downloads, /\.wear-session\.json$/, before, 'the downloaded session')
      await frame.detach()
    },
  )

  await suite.step(
    'with a host that offers saving, Save hands the file to the parent and shows its answer, with no download',
    async () => {
      const before = sessionFiles(downloads)
      const frame = await frameOf('/saving-host', dev.embedUrl)
      const began = []
      const stop = [frame.on(listenDownloads(began)), top.on(listenDownloads(began))]
      await saveFromFrame(frame)
      const received = await top.waitForExpression(
        'window.received.length > 0 && window.received',
        'the host to receive the request',
      )
      const [request] = received
      if (!/\.wear-session\.json$/.test(request.name))
        throw new Error(`the request names ${request.name}`)
      const file = JSON.parse(request.text)
      if (file.format !== 'wearjs-session' || !Array.isArray(file.events))
        throw new Error(`the request carries no session file: ${request.text.slice(0, 120)}`)
      // The answer comes 1.5 s after the acceptance; the page waits for it.
      await frame.waitFor(
        async () => (await barText(frame)).includes(`Saved as host/${request.name}.`),
        "the frame to show the host's answer",
      )
      stop.forEach(off => off())
      if (began.length > 0) throw new Error(`a download began: ${began.join(', ')}`)
      const added = sessionFiles(downloads).filter(name => !before.includes(name))
      if (added.length > 0) throw new Error(`a file was downloaded: ${added.join(', ')}`)
      await frame.detach()
    },
  )

  for (const [route, url, what] of [
    ['/without-token', dev.url, 'without the embed token'],
    ['/wrong-token', wrongUrl, 'with a wrong embed token'],
  ]) {
    await suite.step(`the frame is refused ${what}`, async () => {
      const frame = await frameOf(route, url)
      const body = await frame.waitForExpression(
        "document.body ? document.body.innerText : ''",
        'the frame to commit its refusal',
      )
      if (!/Forbidden/.test(body))
        throw new Error(`the frame did not show a refusal: ${body.slice(0, 120)}`)
      if ((await frame.evaluate("!!document.querySelector('.wear-watch')")) !== false)
        throw new Error('the page rendered inside the refused frame')
      await frame.detach()
    })
  }

  await suite.step(
    'the server refuses a cross-site request for anything but the tokened page',
    async () => {
      const headers = { 'sec-fetch-site': 'cross-site' }
      const get = (url, extra = {}) =>
        fetch(url, { headers: { ...headers, ...extra }, redirect: 'manual' })
      const withToken = await get(dev.embedUrl)
      if (withToken.status !== 200) throw new Error(`the embed URL answered ${withToken.status}`)
      if (withToken.headers.get('x-frame-options'))
        throw new Error('the embed response forbids framing')
      const plain = await get(dev.url)
      if (plain.status !== 403)
        throw new Error(`the plain URL answered ${plain.status} to a cross-site request`)
      const script = await get(
        `${devOrigin}/__wear/app.js?embed=${new URL(dev.embedUrl).searchParams.get('embed')}`,
      )
      if (script.status !== 403)
        throw new Error(
          `the app bundle answered ${script.status} to a cross-site request with the token`,
        )
      const direct = await fetch(dev.url)
      if (direct.status !== 200 || direct.headers.get('x-frame-options') !== 'DENY') {
        throw new Error(
          `a direct load answered ${direct.status} with x-frame-options ${direct.headers.get('x-frame-options')}`,
        )
      }
    },
  )

  await suite.step('the framing page reported no uncaught errors', async () => {
    const errors = top.takeErrors().filter(e => !/Failed to load resource.*403/.test(e.text))
    if (errors.length > 0)
      throw new Error(`the framing page reported: ${errors.map(e => e.text).join(' ;; ')}`)
  })
})
