import * as fs from 'fs'
import * as path from 'path'
import { stageProject } from '../../../test-support/stage-project'
import { starterAppJs } from './commands/init'
import { runTests } from './commands/test'
import { buildProgram } from './index'

/** `wear test` on the starter app, with scenario files that call the scripted shell directly. */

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

const failing = `/* global __scenario */
__scenario({
  name: 'a wrong title',
  platforms: ['wearos'],
  steps: [function (t) { t.equal(t.screen().title, 'Home') }],
})
`

describe('wear test', () => {
  let project = ''

  beforeEach(() => {
    project = stageProject({
      files: {
        'wear.config.json': JSON.stringify({
          appId: 'com.example.starter',
          appName: 'Starter',
          appDir: 'app',
        }),
        'app/app.js': starterAppJs,
        'app/app.scenario.js': passing,
      },
    })
  })

  afterEach(() => fs.rmSync(project, { recursive: true, force: true }))

  it('runs every scenario file of the app on each platform and prints a line for each', () => {
    const run = runTests(project)
    expect(run.exitCode).toBe(0)
    expect(run.lines).toEqual([
      'pass  app/app.scenario.js  watchOS  the starter opens a workout',
      'pass  app/app.scenario.js  Wear OS  the starter opens a workout',
      '2 passed',
    ])
  })

  it('prints the message, the screen and the last calls of a failure and exits with 1', () => {
    fs.mkdirSync(path.join(project, 'app', 'more'))
    fs.writeFileSync(path.join(project, 'app', 'more', 'title.scenario.js'), failing)
    const run = runTests(project)
    expect(run.exitCode).toBe(1)
    expect(run.lines).toContain('skip  app/more/title.scenario.js  watchOS  a wrong title')
    const at = run.lines.indexOf('fail  app/more/title.scenario.js  Wear OS  a wrong title')
    expect(run.lines.slice(at + 1, at + 4)).toEqual([
      '      step 1 of a wrong title: "Workouts" is not "Home"',
      '      screen:',
      '        screen "Workouts" depth=0',
    ])
    expect(run.lines).toContain('      last calls:')
    expect(run.lines[run.lines.length - 1]).toBe('2 passed, 1 failed, 1 skipped')
  })

  it('runs the files it is given, on one platform, and prints JSON', () => {
    fs.writeFileSync(path.join(project, 'app', 'other.scenario.js'), failing)
    const run = runTests(path.join(project, 'app'), {
      files: ['app.scenario.js'],
      platform: 'wearos',
      json: true,
    })
    expect(run.exitCode).toBe(0)
    expect(run.lines).toHaveLength(1)
    expect(JSON.parse(run.lines[0])).toMatchObject([
      { file: 'app/app.scenario.js', platform: 'wearos', status: 'pass', unused: [] },
    ])
  })

  it('runs the release bundle with --bundle release', () => {
    fs.writeFileSync(
      path.join(project, 'app', 'app.scenario.js'),
      `/* global __scenario */
__scenario({ name: 'state', steps: [function (t) { t.state() }] })
`,
    )
    expect(runTests(project, { bundle: 'dev' }).exitCode).toBe(0)
    const release = runTests(project, { bundle: 'release', platform: 'watchos' })
    expect(release.lines[1]).toBe(
      '      step 1 of state: t.state() needs a development bundle, whose developer-tools hook reports it; this run has a release bundle',
    )
  })

  it('says so when the project has no scenario file, and refuses an unknown platform', () => {
    fs.rmSync(path.join(project, 'app', 'app.scenario.js'))
    expect(runTests(project)).toMatchObject({ exitCode: 1, results: [] })
    expect(() => runTests(project, { platform: 'tizen' })).toThrow(
      '--platform is one of watchos, wearos, not "tizen"',
    )
    expect(() => runTests(project, { bundle: 'debug' })).toThrow(
      '--bundle is dev or release, not "debug"',
    )
  })

  it('refuses an unknown engine, an engine of another platform, and Rhino without the Wear OS project', () => {
    expect(() => runTests(project, { engine: 'v8' })).toThrow(
      '--engine is one of quickjs, rhino, not "v8"',
    )
    expect(() => runTests(project, { engine: 'rhino', platform: 'watchos' })).toThrow(
      '--engine rhino runs the scenarios of wearos, not of watchos',
    )
    expect(runTests(project, { engine: 'rhino' })).toEqual({
      lines: [
        '--engine rhino runs the scenarios in a test of the Wear OS project: run "wear add wearos" first',
      ],
      exitCode: 2,
      results: [],
    })
    // A Wear OS shell that runs QuickJS has no Rhino to run them in.
    fs.mkdirSync(path.join(project, 'platforms', 'wearos'), { recursive: true })
    fs.writeFileSync(
      path.join(project, 'wear.config.json'),
      JSON.stringify({
        appId: 'com.example.starter',
        appName: 'Starter',
        appDir: 'app',
        wearos: { engine: 'quickjs' },
      }),
    )
    expect(runTests(project, { engine: 'rhino' })).toEqual({
      lines: [
        'The Wear OS shell of this project runs QuickJS (wearos.engine), so it has no Rhino: run --engine quickjs',
      ],
      exitCode: 2,
      results: [],
    })
  })

  it('is a command of the program with its flags', () => {
    const command = buildProgram(project).commands.find(candidate => candidate.name() === 'test')
    expect(command?.options.map(option => option.long)).toEqual([
      '--platform',
      '--bundle',
      '--update',
      '--json',
      '--engine',
      '--target',
    ])
  })
})
