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
 * The Simulate panel's answers to plugin calls: what the app reported
 * (`failureTables`, `pluginAnswers`), and the commands that set and clear an
 * answer (`setPluginAnswer`, `clearPluginAnswers`). The app checks every
 * answer again and says why when it refuses one; these helpers only keep
 * the form from offering what it would refuse.
 */

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const SITES: readonly FailureSiteName[] = ['watchos', 'wearos', 'dev', 'js']
const WATCHES: readonly string[] = ['watchos', 'wearos']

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

const readDenial = (
  value: unknown,
): { method: string; platforms: ('watchos' | 'wearos')[] } | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const denial = value as Record<string, unknown>
  const method = str(denial.method)
  if (method === undefined) return undefined
  const platforms = Array.isArray(denial.platforms)
    ? denial.platforms.filter((item): item is 'watchos' | 'wearos' => WATCHES.includes(item))
    : []
  return { method, platforms }
}

const readRule = (value: unknown): PluginAnswerRule | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const rule = value as Record<string, unknown>
  const plugin = str(rule.plugin)
  const method = str(rule.method)
  const answer = rule.answer as PluginAnswerRule['answer'] | undefined
  if (
    plugin === undefined ||
    method === undefined ||
    typeof answer !== 'object' ||
    answer === null
  ) {
    return undefined
  }
  const code = str(rule.code)
  const message = str(rule.message)
  return {
    plugin,
    method,
    answer,
    repeat: rule.repeat === true,
    ...(code === undefined ? {} : { code }),
    ...(message === undefined ? {} : { message }),
  }
}

const keepDefined = <T>(list: readonly (T | undefined)[]): T[] =>
  list.filter((item): item is T => item !== undefined)

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** The answers model after a `failureTables` event. */
export function readFailureTables(model: AnswersModel, event: FailureTablesEvent): AnswersModel {
  const tables: ReportedFailureTable[] = listOf(event.tables)
    .filter(
      (table): table is Record<string, unknown> =>
        typeof table === 'object' &&
        table !== null &&
        typeof (table as { plugin?: unknown }).plugin === 'string',
    )
    .map(table => {
      const capability = str(table.capability)
      return {
        plugin: table.plugin as string,
        failures: keepDefined(listOf(table.failures).map(readEntry)),
        ...(capability === undefined ? {} : { capability }),
        denials: keepDefined(listOf(table.denials).map(readDenial)),
      }
    })
  const plugins = Array.isArray(event.plugins)
    ? event.plugins.filter((name): name is string => typeof name === 'string')
    : tables.map(table => table.plugin)
  return {
    ...model,
    reported: true,
    platform: str(event.platform),
    plugins,
    tables,
    shell: keepDefined(listOf(event.shell).map(readEntry)),
  }
}

/** The answers model after a `pluginAnswers` event. */
export function readAnswers(model: AnswersModel, event: PluginAnswersEvent): AnswersModel {
  const used =
    typeof event.used === 'object' && event.used !== null
      ? {
          plugin: String(event.used.plugin),
          method: String(event.used.method),
          ...(typeof event.used.code === 'string' ? { code: event.used.code } : {}),
          at: event.at,
        }
      : model.used
  const refused = str(event.refused)
  return {
    reported: model.reported,
    platform: model.platform,
    plugins: model.plugins,
    tables: model.tables,
    shell: model.shell,
    active: keepDefined(listOf(event.answers).map(readRule)),
    ...(used === undefined ? {} : { used }),
    ...(refused === undefined ? {} : { refused }),
  }
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g
const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

/**
 * The placeholders of a failure message that the tools must give a value
 * for, all but those the app fills in: `{method}`, and for a failure of the
 * shell `{plugin}` and `{setting}`.
 */
export function failureParams(message: string, filled: readonly string[] = ['method']): string[] {
  const names: string[] = []
  for (const match of message.matchAll(PLACEHOLDER)) {
    if (!filled.includes(match[1]) && !names.includes(match[1])) names.push(match[1])
  }
  return names
}

/** The method a failure belongs to when its message names one (`Health.readHeartRate failed: …`). */
export function failureMethod(plugin: string, entry: FailureTableEntry): string | undefined {
  const match = CALL_PREFIX.exec(entry.message)
  return match !== null && match[1] === plugin ? match[2] : undefined
}

/** The value of the choice that resolves a permission request with every permission denied. */
export const PERMISSIONS_DENIED_CHOICE = 'permissionsDenied'
/** The prefix of the values of the shell's failures in the form (`shell:disabled`). */
export const SHELL_CHOICE_PREFIX = 'shell:'

/** One option of the form's answer list. */
export interface FailureChoice {
  /** A table id, `shell:` and a shell failure's id, or {@link PERMISSIONS_DENIED_CHOICE}. */
  readonly value: string
  /** The code the call rejects with; absent for permissions denied, which resolves. */
  readonly code?: string
  /** The message as the table has it, with its placeholders; absent for permissions denied. */
  readonly message?: string
  /** Placeholders that need a value. */
  readonly params: readonly string[]
  readonly label: string
}

/** The shell's failures in words, for the form. */
const SHELL_LABELS: Readonly<Record<string, string>> = {
  disabled: 'turned off in wear.config.json',
  notImplemented: 'not built for this watch',
}

const shellSites = (entry: FailureTableEntry): FailureSiteName[] =>
  entry.sites.filter(site => site === 'watchos' || site === 'wearos')

/** Whether the app runs on a watch (a device session), as opposed to the browser preview. */
const onWatch = (model: AnswersModel): boolean =>
  model.platform !== undefined && WATCHES.includes(model.platform)

/**
 * The answers the form offers for `plugin.method`, in this order: every
 * permission denied, for a permission request the plugin describes; the
 * table's `PERMISSION_DENIED` failures; its other failures; and the shell's
 * `DISABLED` (for a plugin with a capability, a built-in one) and
 * `NOT_IMPLEMENTED` (for a plugin of the app, without one). A table
 * entry is offered when a shell raises it (on a watch, the shell of that
 * platform) and it belongs to `method` or to any method.
 */
export function failureChoices(
  model: AnswersModel,
  plugin: string,
  method: string,
): FailureChoice[] {
  const name = method.trim()
  const table = model.tables.find(item => item.plugin === plugin)
  const platform = model.platform
  const choices: FailureChoice[] = []
  const denial = table?.denials.find(item => item.method === name)
  if (
    denial !== undefined &&
    (!onWatch(model) || (denial.platforms as readonly string[]).includes(platform as string))
  ) {
    choices.push({
      value: PERMISSIONS_DENIED_CHOICE,
      params: [],
      label: 'every permission denied',
    })
  }
  const entries: FailureChoice[] = []
  for (const entry of table?.failures ?? []) {
    const shells = shellSites(entry)
    if (shells.length === 0) continue
    if (onWatch(model) && !shells.includes(platform as FailureSiteName)) continue
    const own = failureMethod(plugin, entry)
    if (own !== undefined && name !== '' && own !== name) continue
    entries.push({
      value: entry.id,
      code: entry.code,
      message: entry.message,
      params: failureParams(entry.message),
      label: `${entry.code} (${entry.id})`,
    })
  }
  const denied = entries.filter(entry => entry.code === 'PERMISSION_DENIED')
  choices.push(...denied, ...entries.filter(entry => entry.code !== 'PERMISSION_DENIED'))
  for (const entry of model.shell) {
    if (entry.id === 'disabled' && table?.capability === undefined) continue
    if (entry.id === 'notImplemented' && table?.capability !== undefined) continue
    const filled = onWatch(model)
      ? ['plugin', 'method', 'setting', 'platform']
      : ['plugin', 'method', 'setting']
    choices.push({
      value: `${SHELL_CHOICE_PREFIX}${entry.id}`,
      code: entry.code,
      message: entry.message
        .replace(/\{plugin\}/g, plugin)
        .replace(
          /\{setting\}/g,
          table?.capability === undefined
            ? '{setting}'
            : `"capabilities": { "${table.capability}": true }`,
        )
        .replace(/\{platform\}/g, onWatch(model) ? (platform as string) : '{platform}'),
      params: failureParams(entry.message, filled),
      label: `${entry.code} (${SHELL_LABELS[entry.id] ?? entry.id})`,
    })
  }
  return choices
}

/**
 * Method names to suggest for `plugin`: those the table's messages name,
 * the permission requests it describes, and those of the plugin's calls so
 * far, sorted.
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
  for (const denial of table?.denials ?? []) found.add(denial.method)
  for (const call of calls) {
    if (call.plugin === plugin && call.method !== '') found.add(call.method)
  }
  return Array.from(found).sort()
}

/** The method of `plugin` the app called last. */
export function latestMethod(calls: readonly BridgeCall[], plugin: string): string | undefined {
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i].plugin === plugin && calls[i].method !== '') return calls[i].method
  }
  return undefined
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
  if (choice === undefined) {
    return { ok: false, message: `Choose an answer for ${plugin}.${method}.` }
  }
  const base = { type: 'setPluginAnswer' as const, plugin, method, repeat: form.repeat }
  if (choice.value === PERMISSIONS_DENIED_CHOICE) {
    return { ok: true, value: { ...base, answer: { kind: 'permissionsDenied' } } }
  }
  const params: Record<string, string> = {}
  for (const name of choice.params) {
    const value = (form.params[name] ?? '').trim()
    if (value === '') return { ok: false, message: `Enter a value for {${name}}.` }
    params[name] = value
  }
  const withParams = choice.params.length > 0 ? { params } : {}
  if (choice.value.startsWith(SHELL_CHOICE_PREFIX)) {
    const failure = choice.value.slice(SHELL_CHOICE_PREFIX.length) as 'disabled' | 'notImplemented'
    return {
      ok: true,
      value: { ...base, answer: { kind: 'shellFailure', failure, ...withParams } },
    }
  }
  return {
    ok: true,
    value: { ...base, answer: { kind: 'failure', failure: choice.value, ...withParams } },
  }
}

/** The command that clears one answer, or every answer. */
export function clearAnswerCommand(rule?: PluginAnswerRule): ClearPluginAnswersCommand {
  return rule === undefined
    ? { type: 'clearPluginAnswers' }
    : { type: 'clearPluginAnswers', plugin: rule.plugin, method: rule.method }
}

/** What an answer does to a call, in a few words: its code, or every permission denied. */
export const answerEffect = (code: string | undefined): string => code ?? 'every permission denied'

/** One line for an answer the app holds: `The next call of Health.readHeartRate gets NATIVE_ERROR.` */
export const describeAnswer = (rule: PluginAnswerRule): string =>
  rule.repeat
    ? `Every call of ${rule.plugin}.${rule.method} gets ${answerEffect(rule.code)}, until you remove this.`
    : `The next call of ${rule.plugin}.${rule.method} gets ${answerEffect(rule.code)}.`
