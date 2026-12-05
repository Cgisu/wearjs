import * as fs from 'fs'
import { stageProject } from '../../../test-support/stage-project'
import { starterAppJs } from './commands/init'
import { runTests } from './commands/test'
import { nativeUnavailable } from './native-build'
import { transcriptDifference } from './testing/engines'

/**
 * `wear test --engine quickjs`: the scenarios run on Node and then in
 * QuickJS, built with the watchOS shell's shim. A scenario passes in the
 * engine when its transcript there equals Node's. Elsewhere than macOS, or
 * without Xcode, the engine case is skipped. The Rhino run needs Gradle and
 * a Wear OS project and is not run by this spec.
 */

const reason = nativeUnavailable([['--find', 'clang']])
const runIt = reason === undefined ? it : it.skip
const named = (title: string): string =>
  reason === undefined ? title : `${title} (skipped: ${reason})`

const passing = `/* global __scenario */
__scenario({
  name: 'the starter opens a workout',
  steps: [
    async function (t) {
      await t.select(t.get('list'), 'run')
      t.equal(t.get('metric', 'Selected').value, 'run')
    },
  ],
})
`

// The message of a TypeError differs between the engines. A warning enters
// the transcript once the scripted shell has handled it, at the next action.
const differing = `/* global __scenario */
__scenario({
  name: 'the message of a TypeError',
  steps: [
    async function (t) {
      var nothing = JSON.parse('null')
      try {
        nothing.x
      } catch (error) {
        console.warn(error.message)
      }
      await t.advance(1)
    },
  ],
})
`

describe('wear test --engine', () => {
  it('lists the entries where two transcripts differ', () => {
    expect(transcriptDifference('[{"render":1},{"call":"Ui.render"}]', '[{"render":1}]')).toEqual([
      '- {"call":"Ui.render"}',
    ])
    expect(transcriptDifference('[{"a":1}]', 'scenario: stopped')).toEqual([
      '- {"a":1}',
      '+ scenario: stopped',
    ])
    expect(transcriptDifference('[1,2]', '[1,2]')).toEqual([])
  })

  runIt(
    named('runs each scenario on Node and then in QuickJS, and compares the transcripts'),
    () => {
      const project = stageProject({
        files: {
          'wear.config.json': JSON.stringify({
            appId: 'com.example.starter',
            appName: 'Starter',
            appDir: 'app',
          }),
          'app/app.js': starterAppJs,
          'app/app.scenario.js': passing,
          'app/native.scenario.js': differing,
        },
      })
      try {
        const steps: string[] = []
        const run = runTests(project, { engine: 'quickjs', log: line => steps.push(line) })
        expect(run.lines.filter(line => !line.startsWith(' '))).toEqual([
          'pass  app/app.scenario.js  watchOS  the starter opens a workout',
          'pass  app/app.scenario.js  watchOS, QuickJS  the starter opens a workout',
          'pass  app/native.scenario.js  watchOS  the message of a TypeError',
          'fail  app/native.scenario.js  watchOS, QuickJS  the message of a TypeError',
          '3 passed, 1 failed',
        ])
        expect(run.exitCode).toBe(1)
        const at = run.lines.indexOf(
          'fail  app/native.scenario.js  watchOS, QuickJS  the message of a TypeError',
        )
        expect(run.lines[at + 1]).toBe(
          '      the transcript in QuickJS differs from the one on Node:',
        )
        expect(run.lines[at + 2]).toBe(
          `      - {"console":"warn: Cannot read properties of null (reading 'x')"}`,
        )
        expect(run.lines[at + 3]).toMatch(/^ {6}\+ \{"console":"warn: /)
        expect(run.results.map(result => result.engine)).toEqual([
          undefined,
          'quickjs',
          undefined,
          'quickjs',
        ])
      } finally {
        fs.rmSync(project, { recursive: true, force: true })
      }
    },
    300_000,
  )
})
