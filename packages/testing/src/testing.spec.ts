import * as assert from 'node:assert'
import * as fs from 'fs'
import * as path from 'path'
import { starterAppJs } from '@wearjs/cli'
import { HAPTICS_FAILURES } from '@wearjs/plugin-haptics/failures'
import { HEALTH_FAILURES } from '@wearjs/plugin-health/failures'
import { stageProject } from '../../../test-support/stage-project'
import { fail, hold, ok, prepareDefinition, raw, resolveAnswer, scenario } from './index'
import { launch, runScenarioFile, scenarioFiles } from './node'

describe('answers', () => {
  it('builds the answer forms', () => {
    expect(ok({ value: 1 })).toEqual({ ok: { value: 1 } })
    expect(ok()).toEqual({ ok: undefined })
    expect(hold()).toEqual({ hold: true })
    expect(raw('{not json')).toEqual({ raw: '{not json' })
    expect(fail('UNAVAILABLE', 'Vault.open failed: locked')).toEqual({
      fail: ['UNAVAILABLE', 'Vault.open failed: locked'],
    })
    expect(fail(HEALTH_FAILURES, 'notInFront')).toEqual({
      failure: { table: HEALTH_FAILURES, id: 'notInFront' },
    })
  })

  it('gives an entry of a table the code and the message the shell sends', () => {
    expect(
      resolveAnswer(fail(HEALTH_FAILURES, 'notInFront'), 'Health', 'readHeartRate', 'wearos'),
    ).toEqual({
      fail: [
        'NATIVE_ERROR',
        'Health.readHeartRate failed: the app must be in front to read the sensor',
      ],
      table: 'Health.notInFront',
    })
    expect(
      resolveAnswer(fail(HAPTICS_FAILURES, 'unsupportedMethod'), 'Haptics', 'play', 'watchos'),
    ).toEqual({
      fail: ['NOT_IMPLEMENTED', 'Haptics.play is not supported'],
      table: 'Haptics.unsupportedMethod',
    })
  })

  it('refuses an entry the platform never raises, and says what to do', () => {
    expect(() =>
      resolveAnswer(fail(HEALTH_FAILURES, 'notInFront'), 'Health', 'readHeartRate', 'watchos'),
    ).toThrow(
      "Health.notInFront is not raised on watchOS (Health.readHeartRate). Give the scenario platforms: ['wearos'], or another answer on watchOS (t.platform).",
    )
  })

  it('refuses an entry of another method or one without the value of a placeholder', () => {
    expect(() =>
      resolveAnswer(fail(HEALTH_FAILURES, 'notInFront'), 'Health', 'startWorkout', 'wearos'),
    ).toThrow(
      'Health.notInFront is a failure of Health.readHeartRate, not of Health.startWorkout (Health.startWorkout).',
    )
    expect(() =>
      resolveAnswer(
        fail(HEALTH_FAILURES, 'startUpdatesFailed'),
        'Health',
        'startUpdates',
        'wearos',
      ),
    ).toThrow('Health.startUpdatesFailed needs a value for {reason} (Health.startUpdates).')
    expect(
      resolveAnswer(
        fail(HEALTH_FAILURES, 'startUpdatesFailed', { reason: 'busy' }),
        'Health',
        'startUpdates',
        'wearos',
      ),
    ).toMatchObject({ fail: ['NATIVE_ERROR', 'Health.startUpdates failed: busy'] })
  })

  it('checks the answers of a definition when it is prepared, those of a function per call', () => {
    expect(() =>
      prepareDefinition(
        { plugins: { 'Health.readHeartRate': fail(HEALTH_FAILURES, 'notInFront') } },
        'watchos',
      ),
    ).toThrow('Health.notInFront is not raised on watchOS')
    expect(() => prepareDefinition({ plugins: { readHeartRate: ok() } }, 'watchos')).toThrow(
      '"readHeartRate" is not a Plugin.method key of plugins',
    )
    const prepared = prepareDefinition(
      { plugins: { 'Health.readHeartRate': () => fail(HEALTH_FAILURES, 'notInFront') } },
      'watchos',
    )
    expect(() =>
      prepared.resolve(fail(HEALTH_FAILURES, 'notInFront'), 'Health', 'readHeartRate'),
    ).toThrow('is not raised on watchOS')
  })

  it('defines a scenario only inside a run', () => {
    expect(() => scenario({ name: 'outside', steps: [] })).toThrow(
      'scenario() runs when wear test or runScenarioFile of @wearjs/testing/node runs the file',
    )
  })
})

describe('in a test runner', () => {
  let workouts = ''
  let starter = ''

  beforeAll(() => {
    workouts = stageProject({ source: 'examples/workouts' })
    starter = stageProject({
      files: {
        'wear.config.json': JSON.stringify({
          appId: 'com.example.starter',
          appName: 'Starter',
          appDir: 'app',
        }),
        'app/app.js': starterAppJs,
      },
      packages: ['@wearjs/plugin-health'],
    })
  })

  afterAll(() => {
    fs.rmSync(workouts, { recursive: true, force: true })
    fs.rmSync(starter, { recursive: true, force: true })
  })

  it('launches the app and drives it; reads are values of this process', async () => {
    const t = await launch({
      project: workouts,
      platform: 'wearos',
      plugins: {
        'Storage.get': ok({ value: '["run"]' }),
        'Storage.set': ok(),
        'Haptics.play': fail(HAPTICS_FAILURES, 'unsupportedMethod'),
      },
    })
    assert.strictEqual(t.screen().title, 'Workouts')
    assert.strictEqual(t.get('metric', 'Done').value, '1')
    await t.select(t.get('list'), 'swim')
    await t.tap(t.get('button', 'Finish'))
    const saved = t.calls('Storage.set')
    assert.deepStrictEqual(saved[saved.length - 1].args, {
      key: 'workouts.done',
      value: '["run","swim"]',
    })
    assert.strictEqual(t.depth(), 0)
    assert.strictEqual(t.get('metric', 'Done').value, '2')
    // The state of a named wearx store, and the theme of the render.
    assert.deepStrictEqual(t.store('log'), { done: ['run', 'swim'] })
    expect(t.tree({ theme: true }).split('\n')[1]).toBe(
      '  theme {"accent":"#ff6b35","positive":"#33cc88"}',
    )
    expect(t.tree().split('\n')[0]).toBe('screen "Workouts" depth=0')
  })

  it('fails an action when a call has no answer', async () => {
    const t = await launch({
      project: workouts,
      plugins: { 'Storage.get': ok({ value: null }), 'Haptics.play': ok() },
    })
    await t.select(t.get('list'), 'run')
    await expect(t.tap(t.get('button', 'Finish'))).rejects.toThrow(
      "the scenario has no answer for Storage.set; add it to `plugins`, for example `'Storage.set': ok()`",
    )
  })

  it('runs a scenario file on each platform, and rejects with its failure', async () => {
    const file = path.join(starter, 'app', 'app.scenario.js')
    fs.writeFileSync(
      file,
      `import { scenario } from '@wearjs/testing'

export default scenario({
  name: 'the detail of a workout',
  steps: [
    async t => {
      await t.select(t.get('list'), 'swim')
      t.equal(t.get('metric', 'Selected').value, 'swim')
    },
  ],
})
`,
    )
    const results = await runScenarioFile(file)
    expect(results.map(result => [result.platform, result.status])).toEqual([
      ['watchos', 'pass'],
      ['wearos', 'pass'],
    ])
    expect(scenarioFiles(undefined, { project: starter })).toEqual([file])
    expect(scenarioFiles('app/*.scenario.js', { project: starter })).toEqual([file])
    expect(scenarioFiles('other/**', { project: starter })).toEqual([])

    fs.writeFileSync(
      file,
      `import { scenario, fail } from '@wearjs/testing'
import { HEALTH_FAILURES } from '@wearjs/plugin-health/failures'

export default scenario({
  name: 'a failure of another platform',
  plugins: { 'Health.readHeartRate': fail(HEALTH_FAILURES, 'notInFront') },
  steps: [],
})
`,
    )
    await expect(runScenarioFile(file, { platform: 'watchos' })).rejects.toThrow(
      "Health.notInFront is not raised on watchOS (Health.readHeartRate). Give the scenario platforms: ['wearos'], or another answer on watchOS (t.platform).",
    )
  })
})
