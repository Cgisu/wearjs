/**
 * The example of the home page (`docs/example/`): it passes its scenario, and
 * the page shows what `wear test` prints for it. The project resolves the
 * packages as an install does, from what `pnpm build` wrote, so the first test
 * is skipped without a build; CI runs this file again after the build.
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { runTests, validateConfig } from '@wearjs/cli'

const ROOT = path.resolve(__dirname, '..')
const EXAMPLE = path.join(__dirname, 'example')
const PACKAGES = ['core', 'ui', 'testing']
const BUILT = PACKAGES.every(name =>
  fs.existsSync(path.join(ROOT, 'packages', name, 'dist', 'index.js')),
)

describe('the example of the home page', () => {
  it.skipIf(!BUILT)('passes its scenario, and the page shows what wear test prints', () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-example-'))
    try {
      fs.mkdirSync(path.join(project, 'app'))
      for (const name of ['app.ts', 'app.scenario.ts']) {
        fs.copyFileSync(path.join(EXAMPLE, name), path.join(project, 'app', name))
      }
      fs.copyFileSync(
        path.join(EXAMPLE, 'wear.config.json'),
        path.join(project, 'wear.config.json'),
      )
      fs.mkdirSync(path.join(project, 'node_modules', '@wearjs'), { recursive: true })
      for (const name of PACKAGES) {
        fs.symlinkSync(
          path.join(ROOT, 'packages', name),
          path.join(project, 'node_modules', '@wearjs', name),
        )
      }
      const run = runTests(project)
      expect(run.exitCode, run.lines.join('\n')).toBe(0)
      const home = fs.readFileSync(path.join(__dirname, 'index.md'), 'utf8')
      expect(home).toContain(['```text', ...run.lines, '```'].join('\n'))
    } finally {
      fs.rmSync(project, { recursive: true, force: true })
    }
  })

  it('has settings that the CLI accepts', () => {
    const text = fs.readFileSync(path.join(EXAMPLE, 'wear.config.json'), 'utf8')
    expect(() => validateConfig(JSON.parse(text))).not.toThrow()
  })
})
