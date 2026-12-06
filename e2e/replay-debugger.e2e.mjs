// `wear replay --inspect=0 --break error` on a stored recording: the process
// opens Node's inspector and waits, a DevTools-protocol client attaches, and
// the replay pauses before the entry the watch flagged `error`. Stepping into
// that entry reaches the app's own callback, and the frame's position maps
// through the script's source map to the app's file and line. No browser is
// needed: the client is the one the browser checks use, on the inspector's
// socket.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { connectInspector } from './lib/browser.mjs'
import { cliBin, repoRoot, waitFor } from './lib/env.mjs'
import { createProject } from './lib/project.mjs'
import { FAULT, storeRecording } from './lib/recording.mjs'
import { runSuite } from './lib/suite.mjs'

const require = createRequire(import.meta.url)
const { parseSourceMap } = require(path.join(repoRoot, 'packages/cli/dist/source-map.js'))

await runSuite(
  'replay under a debugger',
  async suite => {
    const project = createProject()
    suite.cleanup(() => project.remove())
    project.edit(source => `${source}${FAULT}`)
    // The replay names files by the real path of its working folder.
    const real = fs.realpathSync(project.dir)
    const appText = fs.readFileSync(project.appFile, 'utf8')
    const faultLine = appText.split('\n').findIndex(line => line.includes('e2e recorded fault')) + 1
    if (faultLine === 0) throw new Error('the appended fault is not in the app')

    let name
    await suite.step('a recording of the app has an entry flagged error', async () => {
      name = storeRecording(real)
      const records = fs
        .readFileSync(path.join(real, '.wear/recordings', name, 'records.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
      const flagged = records.filter(record => record.flags?.includes('error'))
      if (flagged.length !== 1) {
        throw new Error(`expected one entry flagged error, found ${JSON.stringify(flagged)}`)
      }
    })

    let child
    let output = ''
    let exited
    const client = {}
    await suite.step('wear replay --inspect=0 --break error waits for a debugger', async () => {
      child = spawn(process.execPath, [cliBin, 'replay', name, '--inspect=0', '--break', 'error'], {
        cwd: real,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      suite.cleanup(() => child.kill('SIGKILL'))
      child.stdout.on('data', chunk => (output += chunk))
      child.stderr.on('data', chunk => (output += chunk))
      child.once('exit', code => {
        exited = { code }
      })
      const address = await waitFor(
        () => {
          if (exited) throw new Error(`wear replay exited (${JSON.stringify(exited)}):\n${output}`)
          return /Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/.exec(output)?.[1]
        },
        'the inspector address in the output of wear replay',
        { timeout: 30000 },
      )
      if (!/stops before entry \d+, the first the watch flagged error/.test(output)) {
        throw new Error(`the output does not say where the replay stops:\n${output}`)
      }
      client.url = address
    })

    const scripts = new Map()
    const pauses = []
    let connection
    await suite.step('the client attaches and the replay pauses before the entry', async () => {
      connection = await connectInspector(client.url)
      suite.cleanup(() => connection.close())
      connection.on(message => {
        if (message.method === 'Debugger.scriptParsed')
          scripts.set(message.params.scriptId, message.params)
        if (message.method === 'Debugger.paused') pauses.push(message.params)
      })
      await connection.send('Debugger.enable')
      await connection.send('Runtime.runIfWaitingForDebugger')
      const first = await waitFor(() => pauses[0], 'the first pause')
      const top = first.callFrames[0]
      if (!/wear-replay-entry\.js$/.test(scripts.get(top.location.scriptId)?.url ?? '')) {
        throw new Error(`the first pause is not before the entry: ${JSON.stringify(top)}`)
      }
    })

    await suite.step("stepping into the entry reaches the app's callback", async () => {
      const appUrl = pathToFileURL(path.join(real, '.wear/recordings', name, 'app.js')).href
      let frame
      for (let step = 0; step < 60 && frame === undefined; step++) {
        const seen = pauses.length
        await connection.send('Debugger.stepInto')
        const pause = await waitFor(
          () => pauses.length > seen && pauses[seen],
          'a pause after a step',
        )
        const top = pause.callFrames[0]
        if (scripts.get(top.location.scriptId)?.url === appUrl) frame = top
      }
      if (frame === undefined) throw new Error('sixty steps did not reach app.js of the recording')
      const script = scripts.get(frame.location.scriptId)
      const encoded = /^data:application\/json;charset=utf-8;base64,(.+)$/.exec(
        script.sourceMapURL ?? '',
      )?.[1]
      if (!encoded) throw new Error(`the script has no inline map: ${script.sourceMapURL}`)
      const map = parseSourceMap(Buffer.from(encoded, 'base64').toString('utf8'))
      // The protocol counts lines and columns from 0, the map reader from 1.
      const original = map.lookup(
        frame.location.lineNumber + 1,
        (frame.location.columnNumber ?? 0) + 1,
      )
      if (!original) throw new Error(`the position ${JSON.stringify(frame.location)} is not mapped`)
      const expected = pathToFileURL(
        path.join(real, path.relative(project.dir, project.appFile)),
      ).href
      if (original.source !== expected || original.line !== faultLine) {
        throw new Error(
          `the frame maps to ${original.source}:${original.line}, expected ${expected}:${faultLine}`,
        )
      }
    })

    await suite.step('the replay runs on after a resume and finds no difference', async () => {
      // The last step left the replay paused in the app's callback.
      await connection.send('Debugger.resume')
      // Node waits at its end for a debugger that is still attached.
      await waitFor(() => /no difference in \d+ entries/.test(output), 'the report')
      connection.close()
      await waitFor(() => exited, 'wear replay to end', { timeout: 30000 })
      if (exited.code !== 0 || !/no difference in \d+ entries/.test(output)) {
        throw new Error(`wear replay ended with ${JSON.stringify(exited)}:\n${output}`)
      }
    })
  },
  { browser: false },
)
