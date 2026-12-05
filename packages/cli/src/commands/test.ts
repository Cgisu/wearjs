import * as fs from 'fs'
import * as path from 'path'
import {
  ENGINE_NAMES,
  ENGINE_PLATFORMS,
  TEST_ENGINES,
  engineUnavailable,
  runScenarioFilesInEngine,
  type TestEngine,
} from '../testing/engines'
import {
  findProject,
  findScenarioFiles,
  runScenarioFiles,
  TEST_PLATFORMS,
  type BundleKind,
  type ScenarioResult,
  type TestPlatform,
} from '../testing/scenarios'

/**
 * `wear test`: runs the project's scenario files (`<appDir>/**\/*.scenario.js`
 * and `.ts`) on Node, once for each platform, in a context cut down to the
 * platform's engine, with the app's device bundle; with `engine`, then in
 * that watch engine, where a scenario passes when its
 * transcript equals Node's. It runs no unit tests.
 */

export interface TestCommandOptions {
  /** Scenario files, relative to the folder the command runs in; every one of the project when empty. */
  files?: readonly string[]
  platform?: string
  bundle?: string
  update?: boolean
  json?: boolean
  /** Runs each scenario in a watch engine too, after Node: `quickjs` or `rhino`. */
  engine?: string
  /** Lines of progress, such as the steps of a Gradle run. */
  log?: (line: string) => void
  /** A missing snapshot fails instead of being written; the `CI` variable sets it. */
  ci?: boolean
}

export interface TestRun {
  lines: string[]
  exitCode: number
  results: ScenarioResult[]
}

const PLATFORM_LABEL: Record<TestPlatform, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/** The lines of one result: a line with its status, then what a failure shows, indented. */
export function resultLines(result: ScenarioResult): string[] {
  const place =
    result.engine === undefined
      ? PLATFORM_LABEL[result.platform]
      : `${PLATFORM_LABEL[result.platform]}, ${ENGINE_NAMES[result.engine]}`
  const head = `${result.status}  ${result.file}  ${place}  ${result.name}`
  const lines = [head]
  const indent = (text: string): string[] => text.split('\n').map(line => `      ${line}`)
  if (result.status === 'skip' && result.message) {
    lines.push(...indent(result.message))
  }
  if (result.status === 'fail') {
    lines.push(...indent(result.message ?? 'failed'))
    if (result.tree) lines.push('      screen:', ...indent(result.tree).map(line => `  ${line}`))
    if (result.calls && result.calls.length > 0) {
      lines.push('      last calls:', ...result.calls.map(call => `        ${call}`))
    }
  }
  if (result.unused.length > 0) {
    lines.push(`      answers no call used: ${result.unused.join(', ')}`)
  }
  if (result.notFromTable.length > 0) {
    lines.push(`      not from a failure table: ${result.notFromTable.join(', ')}`)
  }
  return lines
}

export function runTests(cwd: string, options: TestCommandOptions = {}): TestRun {
  if (
    options.platform !== undefined &&
    !(TEST_PLATFORMS as readonly string[]).includes(options.platform)
  ) {
    throw new Error(`--platform is one of ${TEST_PLATFORMS.join(', ')}, not "${options.platform}"`)
  }
  if (options.bundle !== undefined && options.bundle !== 'dev' && options.bundle !== 'release') {
    throw new Error(`--bundle is dev or release, not "${options.bundle}"`)
  }
  const engine = options.engine as TestEngine | undefined
  if (engine !== undefined && !TEST_ENGINES.includes(engine)) {
    throw new Error(`--engine is one of ${TEST_ENGINES.join(', ')}, not "${options.engine}"`)
  }
  if (
    engine !== undefined &&
    options.platform !== undefined &&
    options.platform !== ENGINE_PLATFORMS[engine]
  ) {
    throw new Error(
      `--engine ${engine} runs the scenarios of ${ENGINE_PLATFORMS[engine]}, not of ${options.platform}`,
    )
  }
  const project = findProject(cwd)
  const unavailable = engine === undefined ? undefined : engineUnavailable(engine, project)
  if (unavailable !== undefined) return { lines: [unavailable], exitCode: 2, results: [] }
  const files =
    options.files && options.files.length > 0
      ? options.files.map(file => {
          const full = path.resolve(cwd, file)
          if (!fs.existsSync(full)) throw new Error(`${file} does not exist`)
          return full
        })
      : findScenarioFiles(project)
  if (files.length === 0) {
    return {
      lines: [
        'No scenario files: wear test runs <appDir>/**/*.scenario.js and .scenario.ts. wear init writes app/app.scenario.js beside the starter app.',
      ],
      exitCode: 1,
      results: [],
    }
  }
  // A run does not depend on the machine's time zone, unless a scenario names one.
  const zone = process.env.TZ
  process.env.TZ = 'UTC'
  let results: ScenarioResult[]
  try {
    const shared = {
      bundle: options.bundle as BundleKind | undefined,
      update: options.update,
      ci: options.ci,
    }
    results =
      engine === undefined
        ? runScenarioFiles(project, files, {
            ...shared,
            platforms:
              options.platform === undefined ? undefined : [options.platform as TestPlatform],
          })
        : runScenarioFilesInEngine(project, files, engine, { ...shared, log: options.log })
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
  const failed = results.filter(result => result.status === 'fail').length
  if (options.json) {
    return { lines: [JSON.stringify(results, null, 2)], exitCode: failed > 0 ? 1 : 0, results }
  }
  const count = (status: ScenarioResult['status']): number =>
    results.filter(result => result.status === status).length
  const summary = [
    `${count('pass')} passed`,
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(count('skip') > 0 ? [`${count('skip')} skipped`] : []),
  ].join(', ')
  return {
    lines: [...results.flatMap(resultLines), summary],
    exitCode: failed > 0 ? 1 : 0,
    results,
  }
}
