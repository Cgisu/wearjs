// A recording of a project's app, made without a device: the recording form of
// the project's development bundle runs in the CLI's scripted shell under Node
// (the way the conformance lanes run it), and the records the recorder posts
// are written to `<project>/.wear/recordings/` by the same code `wear dev
// --record` uses. The checks of the debugger and of the page's controls
// start from such a folder, and the fake device of the page check posts the
// same records as `record` events.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { repoRoot } from './env.mjs'

const require = createRequire(import.meta.url)
const cli = file => require(path.join(repoRoot, 'packages/cli/dist', file))
const testingFile = name =>
  fs.readFileSync(path.join(repoRoot, 'packages/cli/testing', name), 'utf8')

/**
 * The scenario the scripted shell plays against the workouts example: its
 * first screen, a list row that opens a screen, and the passing of time. The
 * app of a check adds a timer whose callback throws (`FAULT`), so the entry
 * that fires it is flagged `error`.
 */
export const WORKOUTS_SCENARIO = `
__scenario({
  name: 'e2e-recording',
  plugins: {
    'Storage.get': { ok: { value: '["run"]' } },
    'Storage.set': { ok: {} },
    'Haptics.play': { ok: {} },
  },
  steps: [
    function (t) {
      t.expect(t.render().screen.title === 'Workouts', 'the first screen')
      t.select(t.find('list'), 'swim')
    },
    function (t) {
      t.advance(500)
    },
    function (t) {
      t.expect(t.render().depth === 1, 'the detail screen')
    },
  ],
})
`

/** The text a check appends to the app: a timer that throws, 100 ms after the script starts. */
export const FAULT = "\nsetTimeout(function () { throw new Error('e2e recorded fault') }, 100)\n"

/**
 * Plays `code`, the recording form of a development bundle of the project, in
 * the scripted shell. Returns the texts of the records the recorder posted,
 * the header first, with the `bundleId` the script's first line declares, as
 * the watch posts it.
 */
export function recordScript(
  projectDir,
  code,
  { platform = 'watchos', scenario = WORKOUTS_SCENARIO } = {},
) {
  const { makeBootstrapJs } = cli('platforms/shell-bootstrap.js')
  const { devTransportScript } = cli('platforms/dev-transport-script.js')
  const { testRunConfig } = cli('testing/config.js')
  const { runInNode } = cli('testing/node-harness.js')
  const result = runInNode({
    id: 'e2e.record',
    engine: platform === 'watchos' ? 'quickjs' : 'rhino',
    setup: [
      ['bootstrap.js', makeBootstrapJs(platform)],
      ['transport.js', devTransportScript],
      ['trace.js', testingFile('trace.js')],
      ['driver.js', testingFile('driver.js')],
      ['config.js', `__conformanceConfig(${JSON.stringify(testRunConfig(projectDir))})\n`],
      ['scenario.js', scenario],
    ],
    app: [['bundle.js', code]],
  })
  if (result.status !== 'done') throw new Error(`the scripted run failed: ${result.text}`)
  const transcript = JSON.parse(result.text)
  const [texts] = transcript.filter(entry => 'recording' in entry).map(entry => entry.recording)
  if (!texts) throw new Error('the scripted run recorded nothing')
  const id = /^var __WEAR_BUNDLE_ID__ = "([0-9a-f]{16})";/.exec(code)?.[1]
  return [JSON.stringify({ ...JSON.parse(texts[0]), bundleId: id }), ...texts.slice(1)]
}

/**
 * Builds the recording form of the project's development bundle and plays it
 * in the scripted shell. Returns the form and the records, as `wear dev
 * --record` would have received them.
 */
export function recordProject(projectDir, options = {}) {
  const { buildDeviceBundleDetailed } = cli('commands/sync.js')
  const { recordingForm } = cli('commands/dev-record.js')
  const built = buildDeviceBundleDetailed(projectDir, { dev: true })
  const form = recordingForm(built, projectDir)
  return {
    form,
    texts: recordScript(projectDir, form.code, options),
    platform: options.platform ?? 'watchos',
  }
}

/**
 * Writes a recording of the project into its `.wear/recordings/` folder, as the
 * dev server does for a device session named `device`; returns the folder's name.
 */
export function storeRecording(projectDir, { device = 'Scripted watch', ...options } = {}) {
  const { createRecordings } = cli('commands/dev-record.js')
  const { form, texts, platform } = recordProject(projectDir, options)
  const lines = []
  const recordings = createRecordings({
    projectDir,
    appData: false,
    cliVersion: 'e2e',
    out: line => lines.push(line),
  })
  recordings.keep(form)
  const session = { id: 'e2e-store', platform, name: device, protocolVersion: 1 }
  texts.forEach((text, seq) =>
    recordings.record(session, { type: 'record', at: Date.now(), seq, text }),
  )
  recordings.close()
  const named = lines
    .map(line => /recording .*to \.wear\/recordings\/(\S+)/.exec(line)?.[1])
    .find(Boolean)
  if (!named) throw new Error(`no recording was written:\n${lines.join('\n')}`)
  return named
}
