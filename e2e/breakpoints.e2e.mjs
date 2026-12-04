// A breakpoint in the app's own source file pauses the script of the preview.
// The browser's debugger reads the inline source map of `/__wear/app.js` the
// way this check does: an original file and line become a position in the
// served script, and a paused position becomes a file and a line again.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { launchBrowser } from './lib/browser.mjs'
import { repoRoot } from './lib/env.mjs'
import { createProject, startDev } from './lib/project.mjs'
import { runSuite } from './lib/suite.mjs'
import { previewTitle } from './lib/inspector.mjs'

const require = createRequire(import.meta.url)
const { parseSourceMap } = require(path.join(repoRoot, 'packages/cli/dist/source-map.js'))

/** The statement the breakpoint is set on, found by its text so the check follows the example. */
const TARGET = 'if (!workout) {'

await runSuite('breakpoints in the preview', async suite => {
  const project = createProject()
  suite.cleanup(() => project.remove())
  const dev = await startDev(project)
  suite.cleanup(() => dev.stop())
  const browser = await launchBrowser()
  suite.cleanup(() => browser.close())
  const page = await browser.newPage({ url: dev.url })
  suite.onFailure(
    async () =>
      `screenshot: ${await page.screenshot('breakpoints-failure')}\n# terminal output of wear dev:\n${dev.output}`,
  )

  const appText = fs.readFileSync(project.appFile, 'utf8')
  const targetLine = appText.split('\n').findIndex(line => line.includes(TARGET)) + 1
  if (targetLine === 0) throw new Error(`the example has no line with "${TARGET}"`)

  // Protocol events of the Debugger domain, kept in order.
  const scripts = []
  const pauses = []
  page.on(message => {
    if (message.method === 'Debugger.scriptParsed') scripts.push(message.params)
    if (message.method === 'Debugger.paused') pauses.push(message.params)
  })
  const nextPause = async (count, what) =>
    page.waitFor(() => pauses.length >= count && pauses[count - 1], what)

  let script
  let map
  let appSource
  let breakpointId

  await suite.step(
    'the app runs in the page as /__wear/app.js with an inline source map',
    async () => {
      await page.waitFor(
        async () => (await previewTitle(page)) === 'Workouts',
        'the Workouts screen',
      )
      await page.send('Debugger.enable')
      suite.cleanup(() => page.send('Debugger.disable').catch(() => undefined))
      script = await page.waitFor(
        () =>
          scripts.find(item => new URL(item.url || 'about:blank').pathname === '/__wear/app.js'),
        'the browser to report the script /__wear/app.js',
      )
      const prefix = 'data:application/json;base64,'
      if (!script.sourceMapURL?.startsWith(prefix))
        throw new Error(
          `the script has no inline source map: ${String(script.sourceMapURL).slice(0, 80)}`,
        )
      map = parseSourceMap(
        Buffer.from(script.sourceMapURL.slice(prefix.length), 'base64').toString(),
      )
      if (!map) throw new Error('the inline source map cannot be read')
      appSource = map.sources.find(source => source.replace(/\\/g, '/').endsWith('app/app.js'))
      if (!appSource) throw new Error(`the map does not list app/app.js: ${map.sources.join(', ')}`)
      // The debugger shows the file as the map carries it, at its address beside the script.
      if (map.contentOf(appSource) !== appText)
        throw new Error('the map does not carry the text of app/app.js as it is on disk')
      const shownAt = new URL(appSource, script.url).pathname
      if (shownAt !== '/__wear/app/app.js')
        throw new Error(`the debugger would show app/app.js at ${shownAt}`)
    },
  )

  await suite.step(
    `a breakpoint at app/app.js:${targetLine} binds in the served script`,
    async () => {
      const { scriptSource } = await page.send('Debugger.getScriptSource', {
        scriptId: script.scriptId,
      })
      const lines = scriptSource.split('\n').length
      let generated
      for (let line = 1; line <= lines && !generated; line++) {
        const hit = map
          .onLine(line)
          .find(position => position.source === appSource && position.line === targetLine)
        if (hit) generated = { line, column: hit.generatedColumn }
      }
      if (!generated) throw new Error(`no position of the served script maps to line ${targetLine}`)
      const result = await page.send('Debugger.setBreakpointByUrl', {
        url: script.url,
        lineNumber: generated.line - 1,
        columnNumber: generated.column - 1,
      })
      breakpointId = result.breakpointId
      suite.cleanup(() =>
        page.send('Debugger.removeBreakpoint', { breakpointId }).catch(() => undefined),
      )
      if (result.locations.length === 0) throw new Error('the breakpoint bound to no location')
    },
  )

  const original = location => map.lookup(location.lineNumber + 1, location.columnNumber + 1)

  await suite.step('a tap pauses there, with the locals of the screen function', async () => {
    // Not awaited inside the evaluation: the page stops at the breakpoint.
    await page.evaluate(
      `setTimeout(() => [...document.querySelectorAll('.wear-watch button[data-wear-path]')].find(b => /^Outdoor Run/.test(b.textContent.trim()))?.click(), 0), true`,
    )
    const paused = await nextPause(1, 'the debugger to pause')
    const frame = paused.callFrames[0]
    const at = original(frame.location)
    if (at?.source !== appSource || at.line !== targetLine)
      throw new Error(`paused at ${at?.source}:${at?.line}, not at app/app.js:${targetLine}`)
    if (!paused.hitBreakpoints?.includes(breakpointId))
      throw new Error(`the pause is not the breakpoint's: ${paused.reason}`)
    const { result } = await page.send('Debugger.evaluateOnCallFrame', {
      callFrameId: frame.callFrameId,
      expression: '[workout.id, workout.label, params.workout]',
      returnByValue: true,
    })
    if (JSON.stringify(result.value) !== '["run","Outdoor Run","run"]')
      throw new Error(`unexpected locals: ${JSON.stringify(result)}`)
    const names = []
    for (const scope of frame.scopeChain.filter(item => ['local', 'block'].includes(item.type))) {
      const { result: properties } = await page.send('Runtime.getProperties', {
        objectId: scope.object.objectId,
        ownProperties: true,
      })
      names.push(...properties.map(property => property.name))
    }
    if (!names.includes('workout'))
      throw new Error(`the scopes of the frame have no "workout": ${names.join(', ')}`)
  })

  await suite.step('stepping over moves to the next statement of the same file', async () => {
    await page.send('Debugger.stepOver')
    const paused = await nextPause(2, 'the debugger to pause after the step')
    const at = original(paused.callFrames[0].location)
    if (at?.source !== appSource || !(at.line > targetLine))
      throw new Error(`the step stopped at ${at?.source}:${at?.line}`)
  })

  await suite.step(
    'resuming lets the app go on, and the global scope has no app variables',
    async () => {
      await page.send('Debugger.resume')
      await page.waitFor(
        async () => (await previewTitle(page)) === 'Outdoor Run',
        'the detail screen after the pause',
      )
      await page.send('Debugger.removeBreakpoint', { breakpointId })
      // Outside a pause an evaluation runs in the page's global scope: the app's
      // variables live inside the bundle's function, the developer-tools hook does not.
      const scopes = await page.evaluate('[typeof workout, typeof __WEAR_DEVTOOLS__].join(" ")')
      if (scopes !== 'undefined object')
        throw new Error(`the global scope holds "${scopes}" for workout and the hook`)
      page.expectNoErrors('the dev page')
    },
  )
})
