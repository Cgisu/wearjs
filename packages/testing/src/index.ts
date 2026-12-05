import { failureAnswer, type FailureTable } from '@wearjs/core'
import type {
  Answer,
  AnswerRule,
  FailAnswer,
  FailureCode,
  HoldAnswer,
  OkAnswer,
  Platform,
  RawAnswer,
  RunDefinition,
  ScenarioDefinition,
  Step,
  TableFailure,
} from './types'

export type * from './types'

/*
 * The vocabulary of a scenario: `scenario` hands a definition to the scripted
 * shell of the run, and `ok`, `fail`, `hold` and `raw` build answers. A
 * scenario file is bundled like the app and runs inside the watch engine
 * beside it, so this module imports nothing of Node.
 */

/** Success, with `data` as the call's result. */
export const ok = (data?: unknown): OkAnswer => ({ ok: data })

/** No answer yet: the call waits until a step answers it with `t.answer(call, answer)`. */
export const hold = (): HoldAnswer => ({ hold: true })

/** The data text as it is, JSON or not, as a shell could send it. */
export const raw = (text: string): RawAnswer => ({ raw: text })

/**
 * A failure. `fail(TABLE, id, params?)` is the entry `id` of a plugin's
 * failure table (`import { HEALTH_FAILURES } from
 * '@wearjs/plugin-health/failures'`), with the code and the message the
 * shell answers with; it must be an entry the shell of the run's platform
 * raises, of the method it answers. `fail(code, message)` is a failure
 * written by hand, for a native plugin of the app; a run lists each one as
 * not from a failure table.
 */
export const fail = ((
  first: FailureTable<string> | FailureCode,
  second: string,
  params?: Readonly<Record<string, string | number>>,
): TableFailure | FailAnswer =>
  typeof first === 'string'
    ? { fail: [first, second] }
    : {
        failure: { table: first, id: second, ...(params === undefined ? {} : { params }) },
      }) as Fail

/** The two forms of {@link fail}. */
export interface Fail {
  <K extends string>(
    table: FailureTable<K>,
    id: K,
    params?: Readonly<Record<string, string | number>>,
  ): TableFailure
  (code: FailureCode, message: string): FailAnswer
}

const PLATFORM_NAMES: Record<Platform, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/**
 * The answer `answer` gives a call of `plugin.method` on `platform`: an entry
 * of a failure table becomes the code and the message the shell sends, or
 * throws when no shell answers that call with it. Other answers are as they
 * are.
 */
export function resolveAnswer(
  answer: Answer,
  plugin: string,
  method: string,
  platform: Platform,
): Exclude<Answer, TableFailure> {
  if (answer === null || typeof answer !== 'object' || !('failure' in answer)) return answer
  const { table, id, params } = answer.failure
  const result = failureAnswer(table, id, { plugin, method, platform, params })
  if ('refused' in result) {
    const spec = Object.prototype.hasOwnProperty.call(table.specs, id) ? table.specs[id] : undefined
    const elsewhere =
      spec === undefined ? [] : spec.sites.filter(site => site === 'watchos' || site === 'wearos')
    const hint =
      elsewhere.length > 0 && !elsewhere.includes(platform)
        ? ` Give the scenario platforms: [${elsewhere.map(site => `'${site}'`).join(', ')}], or another answer on ${PLATFORM_NAMES[platform]} (t.platform).`
        : ''
    throw new Error(`${result.refused.replace(/\.$/, '')} (${plugin}.${method}).${hint}`)
  }
  return {
    fail: [result.error.code, result.error.message],
    table: `${table.plugin}.${id}`,
  }
}

/** Every table entry among the answers of `rule`, checked now; a function's answers are checked per call. */
function checkRule(rule: AnswerRule, key: string, platform: Platform): void {
  const dot = key.indexOf('.')
  if (dot <= 0) throw new Error(`"${key}" is not a Plugin.method key of plugins`)
  const plugin = key.slice(0, dot)
  const method = key.slice(dot + 1)
  for (const answer of Array.isArray(rule) ? rule : [rule]) {
    if (typeof answer !== 'function') resolveAnswer(answer, plugin, method, platform)
  }
}

/**
 * A definition as the scripted shell takes it on `platform`: its answers
 * checked, and `resolve`, which turns an entry of a failure table into what
 * the shell sends.
 */
export function prepareDefinition<D extends RunDefinition>(
  definition: D,
  platform: Platform,
): D & { resolve: (answer: Answer, plugin: string, method: string) => Answer } {
  for (const [key, rule] of Object.entries(definition.plugins ?? {})) {
    checkRule(rule, key, platform)
  }
  return {
    ...definition,
    resolve: (answer: Answer, plugin: string, method: string) =>
      resolveAnswer(answer, plugin, method, platform),
  }
}

interface RunGlobals {
  WEAR_PLATFORM?: string
  __scenario?: (definition: unknown) => void
}

/**
 * Defines the scenario of a scenario file: `export default scenario({ … })`.
 * It runs when `wear test` or `runScenarioFile` evaluates the file in the
 * engine of a run, and throws anywhere else. On a platform the scenario does
 * not name, its answers are not checked: the run skips it.
 */
export function scenario(definition: ScenarioDefinition): ScenarioDefinition {
  const run = globalThis as RunGlobals
  if (typeof run.__scenario !== 'function') {
    throw new Error(
      'scenario() runs when wear test or runScenarioFile of @wearjs/testing/node runs the file',
    )
  }
  const platform = run.WEAR_PLATFORM as Platform
  const skipped = definition.platforms !== undefined && definition.platforms.indexOf(platform) < 0
  run.__scenario(skipped ? definition : prepareDefinition(definition, platform))
  return definition
}

export type { Step }
