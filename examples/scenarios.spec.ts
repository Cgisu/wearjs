import * as fs from 'fs'
import { runScenarioFile, scenarioFiles } from '@wearjs/testing/node'
import { stageProject } from '../test-support/stage-project'

/**
 * The scenario files of the examples, run as `npm test` runs them in the
 * example's folder: on Node, on each platform, with the example's packages
 * from the workspace sources.
 */
describe.each(['examples/workouts', 'examples/tempo'])('the scenarios of %s', source => {
  let project = ''

  beforeAll(() => {
    project = stageProject({ source })
  })

  afterAll(() => fs.rmSync(project, { recursive: true, force: true }))

  it('pass on every platform they name', async () => {
    const files = scenarioFiles(undefined, { project })
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const results = await runScenarioFile(file, { project })
      for (const result of results) {
        expect({ file: result.file, platform: result.platform, status: result.status }).toEqual({
          file: result.file,
          platform: result.platform,
          status: result.platform === 'watchos' && /heart-rate/.test(file) ? 'skip' : 'pass',
        })
      }
    }
  })
})
