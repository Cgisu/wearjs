// The browser's own DevTools window with the unpacked extension loaded
// (`launchBrowser({ extension })`): the DevTools front end is a page target of
// its own, and an extension's panel is a frame of it, in the extension's
// process. The front end shows a panel through its own modules; that part
// depends on how DevTools is built and says so when it fails.
import { waitFor } from './env.mjs'

const FRONTEND = /^devtools:\/\//

// Installed in every frame of the DevTools window before its scripts run.
const WATCH_POLICY = `window.__csp = []
document.addEventListener('securitypolicyviolation', event => window.__csp.push(event.violatedDirective + ' ' + (event.blockedURI || 'inline')))`

/**
 * The tab the browser opened at start, with the DevTools window
 * `--auto-open-devtools-for-tabs` opened for it. Using that tab keeps one
 * DevTools window in the browser.
 *
 * @param {import('./browser.mjs').Browser} browser
 */
export async function firstTabWithDevtools(browser) {
  const { targetInfos } = await browser.send('Target.getTargets')
  const tab = targetInfos.find(t => t.type === 'page' && !FRONTEND.test(t.url))
  if (!tab) throw new Error('the browser has no tab')
  const page = await browser.attach(tab.targetId)
  const frontend = await waitFor(
    async () => {
      const found = (await browser.send('Target.getTargets')).targetInfos.filter(t =>
        FRONTEND.test(t.url),
      )
      if (found.length > 1)
        throw new Error(`more than one DevTools window: ${found.map(t => t.url).join(', ')}`)
      return found[0]
    },
    'the DevTools window of the tab',
    { timeout: 20000 },
  )
  const devtools = await browser.attach(frontend.targetId, ['Runtime'])
  return { page, devtools: await watchFrames(browser, devtools) }
}

/**
 * Attach to every frame the DevTools window has or opens, keeping new ones
 * paused until the policy watch is installed and errors are collected.
 */
async function watchFrames(browser, devtools) {
  const frames = new Map()
  const failures = []
  devtools.on(async message => {
    if (message.method !== 'Target.attachedToTarget') return
    const { sessionId, targetInfo, waitingForDebugger } = message.params
    const target = browser.adopt(sessionId, targetInfo.targetId)
    try {
      // Workers of the window are let go on; only its frames are watched.
      if (targetInfo.type === 'iframe') {
        for (const domain of ['Page', 'Runtime', 'Log']) await target.send(`${domain}.enable`)
        await target.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_POLICY })
        frames.set(targetInfo.targetId, target)
      }
    } catch (error) {
      failures.push(`${targetInfo.url}: ${error.message}`)
    } finally {
      if (waitingForDebugger) await target.send('Runtime.runIfWaitingForDebugger').catch(() => {})
    }
  })
  await devtools.send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
  })
  return {
    page: devtools,
    /** The frame of the DevTools window whose URL matches, once it has loaded. */
    async frame(match, description, timeout = 20000) {
      return waitFor(
        async () => {
          if (failures.length > 0)
            throw new Error(`could not watch a frame of DevTools: ${failures.join(' ;; ')}`)
          const { targetInfos } = await browser.send('Target.getTargets')
          const info = targetInfos.find(t => frames.has(t.targetId) && match(t.url))
          if (!info) return undefined
          const frame = frames.get(info.targetId)
          const ready = await frame
            .evaluate("document.readyState === 'complete' && Array.isArray(window.__csp)")
            .catch(() => false)
          return ready ? frame : undefined
        },
        description,
        { timeout },
      )
    },
    /** The ids of the panels DevTools lists, in its own words. */
    panelIds: () =>
      devtools.evaluate(`(async () => {
        const { InspectorView } = await import(new URL('ui/legacy/legacy.js', location.href).href)
        return InspectorView.InspectorView.instance().tabbedPane.tabIds()
      })()`),
    /** Show the panel with id `id` as a click on its tab does. */
    showPanel: id =>
      devtools.evaluate(`(async () => {
        const { InspectorView } = await import(new URL('ui/legacy/legacy.js', location.href).href)
        await InspectorView.InspectorView.instance().showPanel(${JSON.stringify(id)})
        return InspectorView.InspectorView.instance().tabbedPane.selectedTabId
      })()`),
  }
}

/**
 * Show the extension's panel titled `title` in the DevTools window and return
 * its page (`chrome-extension://<id>/<path>`).
 *
 * @param {Awaited<ReturnType<typeof firstTabWithDevtools>>['devtools']} devtools
 */
export async function showExtensionPanel(
  devtools,
  { extensionId, title, path = 'panel.html', timeout = 20000 },
) {
  const origin = `chrome-extension://${extensionId}`
  const id = await waitFor(
    async () => {
      const ids = await devtools.panelIds()
      return ids.find(panel => panel === `${origin}${title}`)
    },
    `DevTools to list the panel "${title}" of the extension`,
    { timeout },
  ).catch(error => {
    throw new Error(
      `${error.message} (DevTools lists its panels through ui/legacy/legacy.js; a change of the DevTools front end shows here)`,
    )
  })
  const shown = await devtools.showPanel(id)
  if (shown !== id) throw new Error(`DevTools shows "${shown}" instead of "${id}"`)
  return devtools.frame(
    url => url === `${origin}/${path}`,
    `the panel frame ${origin}/${path}`,
    timeout,
  )
}
