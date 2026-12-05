import * as path from 'path'
import {
  findProject,
  findScenarioFiles,
  launchApp,
  runScenarioFiles,
  type ScenarioResult,
} from '@wearjs/cli'
import { prepareDefinition } from './index'
import type { Platform, RunDefinition, Step } from './types'

/*
 * The kit inside the process of a test runner on Node: the app runs in a
 * Node `vm` context shaped like the platform's watch engine, with the device
 * bundle `wear sync --dev` builds and the platform's bootstrap. Node only.
 */

/** What {@link launch} runs. */
export interface LaunchOptions extends RunDefinition {
  /** The project folder; by default the nearest folder above the working folder with wear.config.json. */
  project?: string
  /** One platform; `watchos` by default. */
  platform?: Platform
  /** `dev` (the default) or `release`. */
  bundle?: 'dev' | 'release'
}

/**
 * Starts the app with these answers and runs it until it is idle. The step
 * object it resolves with is the one a scenario file's steps get; its reads
 * return copies of the values, and its actions run the app until it is idle
 * again. `t.snapshot(name)` is for scenario files: compare `t.tree()` with
 * the runner's own snapshot assertion instead.
 */
export async function launch(options: LaunchOptions = {}): Promise<Step> {
  const { project, platform = 'watchos', bundle, ...definition } = options
  const app = launchApp(prepareDefinition(definition, platform), { project, platform, bundle })
  return app as unknown as Step
}

/** Options of {@link runScenarioFile}. */
export interface ScenarioFileOptions {
  /** The project folder; by default the nearest folder above the file with wear.config.json. */
  project?: string
  /** One platform instead of each the project has added. */
  platform?: Platform
  /** Rewrite the stored snapshots. */
  update?: boolean
}

const PLATFORM_NAMES: Record<Platform, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/** The message of a failed result, with the screen and the last calls. */
function failureText(result: ScenarioResult): string {
  const lines = [
    `${result.file} on ${PLATFORM_NAMES[result.platform]}: ${result.message ?? 'failed'}`,
  ]
  if (result.tree) lines.push('', result.tree)
  if (result.calls && result.calls.length > 0) lines.push('', 'last calls:', ...result.calls)
  return lines.join('\n')
}

/**
 * Runs a scenario file on Node, on each platform, and resolves with the
 * results; rejects with the first failure. A missing snapshot is written,
 * unless the `CI` variable is set, when it fails.
 */
export async function runScenarioFile(
  file: string,
  options: ScenarioFileOptions = {},
): Promise<ScenarioResult[]> {
  const full = path.resolve(file)
  const project = options.project ?? findProject(path.dirname(full))
  const ci = process.env.CI
  const results = runScenarioFiles(project, [full], {
    platforms: options.platform === undefined ? undefined : [options.platform],
    update: options.update,
    ci: ci !== undefined && ci !== '' && ci !== 'false' && ci !== '0',
  })
  const failed = results.find(result => result.status === 'fail')
  if (failed) throw new Error(failureText(failed))
  return results
}

/**
 * The scenario files of a project (`<appDir>/**\/*.scenario.js` and `.ts`),
 * as absolute paths; with `pattern`, those whose path relative to the
 * project it matches (`*` within a folder, `**` across folders).
 */
export function scenarioFiles(pattern?: string, options: { project?: string } = {}): string[] {
  const project = options.project ?? findProject()
  const files = findScenarioFiles(project)
  if (pattern === undefined) return files
  const expression = new RegExp(
    `^${pattern
      .split('**')
      .map(part =>
        part
          .split('*')
          .map(text => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^/]*'),
      )
      .join('.*')}$`,
  )
  return files.filter(file =>
    expression.test(path.relative(project, file).split(path.sep).join('/')),
  )
}

export type { ScenarioResult }
