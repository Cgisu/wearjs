import type {
  ClearPluginAnswersCommand,
  FailureSiteName,
  FailureTableEntry,
  FailureTablesEvent,
  PluginAnswerRule,
  PluginAnswersEvent,
  SetPluginAnswerCommand,
} from '@wearjs/core/devtools'
import type { ParseResult } from './input'
import type { AnswersModel, BridgeCall, ReportedFailureTable } from './types'

/*
 * The Bridge panel's answers to plugin calls: what the app reported
 * (`failureTables`, `pluginAnswers`), and the commands that set and clear an
 * answer (`setPluginAnswer`, `clearPluginAnswers`). The app checks every
 * answer again and says why when it refuses one; these helpers only keep
 * the form from offering what it would refuse.
 */

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const SITES: readonly FailureSiteName[] = ['watchos', 'wearos', 'dev', 'js']

const readEntry = (value: unknown): FailureTableEntry | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const entry = value as Record<string, unknown>
  const id = str(entry.id)
  const code = str(entry.code)
  const message = str(entry.message)
  if (id === undefined || code === undefined || message === undefined) return undefined
  const sites = Array.isArray(entry.sites)
    ? entry.sites.filter((site): site is FailureSiteName => SITES.includes(site as FailureSiteName))
    : []
  return { id, code, message, sites }
}

const readRule = (value: unknown): PluginAnswerRule | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const rule = value as Record<string, unknown>
  const plugin = str(rule.plugin)
  const method = str(rule.method)
  const code = str(rule.code)
  const message = str(rule.message)
  const answer = rule.answer as PluginAnswerRule['answer'] | undefined
  if (
    plugin === undefined ||
    method === undefined ||
    code === undefined ||
    message === undefined ||
    typeof answer !== 'object' ||
    answer === null
  ) {
    return undefined
  }
  return { plugin, method, answer, repeat: rule.repeat === true, code, message }
}

const keepDefined = <T>(list: readonly (T | undefined)[]): T[] =>
  list.filter((item): item is T => item !== undefined)

/** The answers model after a `failureTables` event. */
export function readFailureTables(model: AnswersModel, event: FailureTablesEvent): AnswersModel {
  const tables: ReportedFailureTable[] = (Array.isArray(event.tables) ? event.tables : [])
    .filter(table => typeof table?.plugin === 'string')
    .map(table => ({
      plugin: table.plugin,
      failures: keepDefined((Array.isArray(table.failures) ? table.failures : []).map(readEntry)),
    }))
  const plugins = Array.isArray(event.plugins)
    ? event.plugins.filter((name): name is string => typeof name === 'string')
    : tables.map(table => table.plugin)
  return {
    ...model,
    reported: true,
    platform: str(event.platform),
    plugins,
    tables,
  }
}

/** The answers model after a `pluginAnswers` event. */
export function readAnswers(model: AnswersModel, event: PluginAnswersEvent): AnswersModel {
  const used =
    typeof event.used === 'object' && event.used !== null
      ? {
          plugin: String(event.used.plugin),
          method: String(event.used.method),
          code: String(event.used.code),
          at: event.at,
        }
      : model.used
  const refused = str(event.refused)
  return {
    reported: model.reported,
    platform: model.platform,
    plugins: model.plugins,
    tables: model.tables,
    active: keepDefined((Array.isArray(event.answers) ? event.answers : []).map(readRule)),
    ...(used === undefined ? {} : { used }),
    ...(refused === undefined ? {} : { refused }),
  }
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g
const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

/** The placeholders of a failure message that the tools must give a value for: all but `{method}`. */
export function failureParams(message: string): string[] {
  const names: string[] = []
  for (const match of message.matchAll(PLACEHOLDER)) {
    if (match[1] !== 'method' && !names.includes(match[1])) names.push(match[1])
  }
  return names
}

/** The method a failure belongs to when its message names one (`Health.readHeartRate failed: …`). */
export function failureMethod(plugin: string, entry: FailureTableEntry): string | undefined {
  const match = CALL_PREFIX.exec(entry.message)
  return match !== null && match[1] === plugin ? match[2] : undefined
}

/** The value of the denied-permission choice in the form. */
export const PERMISSION_DENIED_CHOICE = 'permissionDenied'

/** One option of the form's failure list. */
export interface FailureChoice {
  /** The table id, or {@link PERMISSION_DENIED_CHOICE}. */
  readonly value: string
  readonly code: string
  /** The message as the table has it, with its placeholders. */
  readonly message: string
  /** Placeholders that need a value. */
  readonly params: readonly string[]
  readonly label: string
}

const shellSites = (entry: FailureTableEntry): FailureSiteName[] =>
  entry.sites.filter(site => site === 'watchos' || site === 'wearos')

/**
 * The failures the form offers for `plugin.method`: a denied permission, then
 * the table's entries that a shell raises (on a watch, the shell of that
 * platform) and that belong to `method` or to any method.
 */
export function failureChoices(
  model: AnswersModel,
  plugin: string,
  method: string,
): FailureChoice[] {
  const choices: FailureChoice[] = [
    {
      value: PERMISSION_DENIED_CHOICE,
      code: 'PERMISSION_DENIED',
      message: `${plugin}.{method} failed: permission denied`,
      params: [],
      label: 'Permission denied (PERMISSION_DENIED)',
    },
  ]
  const table = model.tables.find(item => item.plugin === plugin)
  const platform = model.platform
  for (const entry of table?.failures ?? []) {
    const shells = shellSites(entry)
    if (shells.length === 0) continue
    if (
      platform !== undefined &&
      platform !== 'dev' &&
      !shells.includes(platform as FailureSiteName)
    )
      continue
    const own = failureMethod(plugin, entry)
    if (own !== undefined && method.trim() !== '' && own !== method.trim()) continue
    choices.push({
      value: entry.id,
      code: entry.code,
      message: entry.message,
      params: failureParams(entry.message),
      label: `${entry.id} (${entry.code})`,
    })
  }
  return choices
}

/**
 * Method names to suggest for `plugin`: those the table's messages name and
 * those of the plugin's calls so far, sorted.
 */
export function answerMethods(
  model: AnswersModel,
  calls: readonly BridgeCall[],
  plugin: string,
): string[] {
  const found = new Set<string>()
  const table = model.tables.find(item => item.plugin === plugin)
  for (const entry of table?.failures ?? []) {
    const own = failureMethod(plugin, entry)
    if (own !== undefined && shellSites(entry).length > 0) found.add(own)
  }
  for (const call of calls) {
    if (call.plugin === plugin && call.method !== '') found.add(call.method)
  }
  return Array.from(found).sort()
}

/** What the form holds when Set is pressed. */
export interface AnswerForm {
  readonly plugin: string
  readonly method: string
  readonly choice: string
  readonly params: Readonly<Record<string, string>>
  readonly repeat: boolean
}

/** Validate the form and build its `setPluginAnswer` command. */
export function answerCommand(
  model: AnswersModel,
  form: AnswerForm,
): ParseResult<SetPluginAnswerCommand> {
  const plugin = form.plugin.trim()
  const method = form.method.trim()
  if (plugin === '') return { ok: false, message: 'Choose a plugin.' }
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(method)) {
    return { ok: false, message: 'Enter the name of a method, for example readHeartRate.' }
  }
  const choice = failureChoices(model, plugin, method).find(item => item.value === form.choice)
  if (choice === undefined)
    return { ok: false, message: `Choose a failure of ${plugin}.${method}.` }
  const base = { type: 'setPluginAnswer' as const, plugin, method, repeat: form.repeat }
  if (choice.value === PERMISSION_DENIED_CHOICE) {
    return { ok: true, value: { ...base, answer: { kind: 'permissionDenied' } } }
  }
  const params: Record<string, string> = {}
  for (const name of choice.params) {
    const value = (form.params[name] ?? '').trim()
    if (value === '') return { ok: false, message: `Enter a value for {${name}}.` }
    params[name] = value
  }
  return {
    ok: true,
    value: {
      ...base,
      answer:
        choice.params.length > 0
          ? { kind: 'failure', failure: choice.value, params }
          : { kind: 'failure', failure: choice.value },
    },
  }
}

/** The command that clears one answer, or every answer. */
export function clearAnswerCommand(rule?: PluginAnswerRule): ClearPluginAnswersCommand {
  return rule === undefined
    ? { type: 'clearPluginAnswers' }
    : { type: 'clearPluginAnswers', plugin: rule.plugin, method: rule.method }
}

/** One line for an answer the app holds: `Health.readHeartRate: NATIVE_ERROR, next call`. */
export function describeAnswer(rule: PluginAnswerRule): string {
  return `${rule.plugin}.${rule.method}: ${rule.code}, ${rule.repeat ? 'every call until cleared' : 'next call'}`
}
