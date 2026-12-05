import * as fs from 'fs'
import * as path from 'path'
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
 * platform's engine, with the app's device bundle. It runs no unit tests.
 */

export interface TestCommandOptions {
  /** Scenario files, relative to the folder the command runs in; every one of the project when empty. */
  files?: readonly string[]
  platform?: string
  bundle?: string
  update?: boolean
  json?: boolean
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
  const head = `${result.status}  ${result.file}  ${PLATFORM_LABEL[result.platform]}  ${result.name}`
  const lines = [head]
  const indent = (text: string): string[] => text.split('\n').map(line => `      ${line}`)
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
  const project = findProject(cwd)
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
    results = runScenarioFiles(project, files, {
      platforms: options.platform === undefined ? undefined : [options.platform as TestPlatform],
      bundle: options.bundle as BundleKind | undefined,
      update: options.update,
      ci: options.ci,
    })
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
