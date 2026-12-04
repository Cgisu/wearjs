import { WearError } from '../errors'
import type { FailureTable } from '../failures'
import { getPlatform } from '../platform'
import { emitDevtools, onDevtoolsCommand } from './hook'
import type {
  FailureTableEntry,
  PluginAnswer,
  PluginAnswerRule,
  SetPluginAnswerCommand,
} from './protocol'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/*
 * Answers the developer tools give to plugin calls (`setPluginAnswer`).
 * Development builds only: every entry point is guarded by `__WEAR_DEV__`,
 * written out in place, so a release bundle keeps none of this module.
 *
 * Two places consult the answers before a call goes out: the bridge on a
 * watch (`NativeBridge.call`, by bridge method), and the development path of
 * `registerPlugin` in the browser preview (by the method of the plugin's
 * API). An answered call rejects there, and its request never reaches the
 * shell or the development fallback.
 */

interface Rule {
  plugin: string
  method: string
  answer: PluginAnswer
  repeat: boolean
  /** Builds the failure; checked when the rule was set, so it does not throw. */
  error(): WearError
}

// Plain literals, so a release bundle that keeps this module for its load-time
// code keeps nothing of it.
let tables: FailureTable<string>[] = []
let plugins: string[] = []
let rules: Rule[] = []
let stopCommands: (() => void) | undefined

/**
 * Offer the failure table of a plugin to the developer tools, which can then
 * answer the plugin's calls with one of its failures. A plugin calls this at
 * load in development builds:
 *
 * ```ts
 * declare const __WEAR_DEV__: unknown
 * if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) registerFailures(MY_FAILURES)
 * ```
 *
 * Written out in place like this, the check leaves the table and the call
 * out of a release bundle. A no-op unless developer tools are enabled; a
 * second table for the same plugin replaces the first.
 */
export function registerFailures(table: FailureTable<string>): void {
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    install()
    tables = tables.filter(item => item.plugin !== table.plugin)
    tables.push(table)
    notePlugin(table.plugin)
  }
}

/** Remember that the app registered plugin `name` (development builds; `registerPlugin` calls it). */
export function notePlugin(name: string): void {
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    install()
    if (plugins.indexOf(name) < 0) plugins.push(name)
  }
}

/**
 * The failure the tools set for the next call of `plugin.method`, if any. An
 * answer of the next call only is used up by this call. Development builds
 * only; the callers guard it as well.
 */
export function takeAnswer(plugin: string, method: string): WearError | undefined {
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    return take(plugin, method)
  }
  return undefined
}

function take(plugin: string, method: string): WearError | undefined {
  let index = -1
  for (let i = 0; i < rules.length; i++) {
    if (rules[i].plugin === plugin && rules[i].method === method) index = i
  }
  if (index < 0) return undefined
  const rule = rules[index]
  const error = rule.error()
  if (!rule.repeat) {
    rules = rules.slice(0, index).concat(rules.slice(index + 1))
    publishAnswers({ used: { plugin, method, code: error.code } })
  }
  return error
}

/** Forget every table, plugin and answer, and the command handlers (tests, after `resetDevtools`). */
export function resetPluginAnswers(): void {
  stopCommands?.()
  stopCommands = undefined
  tables = []
  plugins = []
  rules = []
}

const tableOf = (plugin: string): FailureTable<string> | undefined => {
  for (const table of tables) if (table.plugin === plugin) return table
  return undefined
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g
const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

const PLATFORM_NAMES: Record<string, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

const describeRule = (rule: Rule): PluginAnswerRule => {
  const error = rule.error()
  return {
    plugin: rule.plugin,
    method: rule.method,
    answer: rule.answer,
    repeat: rule.repeat,
    code: error.code,
    message: error.message,
  }
}

interface AnswersNote {
  refused?: string
  used?: { plugin: string; method: string; code: string }
}

function publishAnswers(note: AnswersNote): void {
  emitDevtools({ type: 'pluginAnswers', answers: rules.map(describeRule), ...note })
}

function publishTables(): void {
  emitDevtools({
    type: 'failureTables',
    tables: tables.map(table => ({
      plugin: table.plugin,
      failures: Object.keys(table.specs).map((id): FailureTableEntry => ({
        id,
        code: table.specs[id].code,
        message: table.specs[id].message,
        sites: table.specs[id].sites.slice(),
      })),
    })),
    plugins: plugins.slice(),
    platform: getPlatform(),
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isName = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(value)

/**
 * The rule a command asks for, or the reason it is refused. A failure must be
 * an entry of the plugin's table that a shell raises (on a watch: the shell
 * of this platform), of the method it answers, with a value for every
 * placeholder of its message.
 */
function ruleOf(command: SetPluginAnswerCommand): Rule | string {
  // A command is JSON from a tool: every field is checked.
  const { plugin, method } = command as { plugin?: unknown; method?: unknown }
  const answer = command.answer as unknown
  if (!isName(plugin) || !isName(method)) {
    return 'An answer needs a plugin and a method name, for example Health and readHeartRate.'
  }
  if (plugin === 'Ui') {
    return 'Ui is the render channel of the runtime, not a plugin; its calls cannot be answered.'
  }
  if (plugins.indexOf(plugin) < 0) {
    return `The app has not registered a plugin named ${plugin}.`
  }
  const repeat = command.repeat === true
  if (!isRecord(answer)) return 'The answer is missing.'
  if (answer.kind === 'permissionDenied') {
    return {
      plugin,
      method,
      answer: { kind: 'permissionDenied' },
      repeat,
      error: () =>
        new WearError(`${plugin}.${method} failed: permission denied`, 'PERMISSION_DENIED', {
          plugin,
          method,
        }),
    }
  }
  if (answer.kind !== 'failure' || typeof answer.failure !== 'string') {
    return 'The answer is neither a failure of the plugin nor a denied permission.'
  }
  const table = tableOf(plugin)
  if (table === undefined) {
    return `${plugin} has no failure table in this app, so only a denied permission can answer its calls.`
  }
  const id = answer.failure
  if (!Object.prototype.hasOwnProperty.call(table.specs, id)) {
    return `${plugin} has no failure "${id}" in its failure table.`
  }
  const spec = table.specs[id]
  const shells = spec.sites.filter(site => site === 'watchos' || site === 'wearos')
  if (shells.length === 0) {
    return `${plugin}.${id} is raised by the plugin's JavaScript, not by a shell, so it cannot answer a call.`
  }
  const platform = getPlatform()
  if (platform !== 'dev' && shells.indexOf(platform) < 0) {
    return `${plugin}.${id} is not raised on ${PLATFORM_NAMES[platform] ?? platform}.`
  }
  const fixed = CALL_PREFIX.exec(spec.message)
  if (fixed !== null && fixed[1] === plugin && fixed[2] !== method) {
    return `${plugin}.${id} is a failure of ${plugin}.${fixed[2]}, not of ${plugin}.${method}.`
  }
  const given: Record<string, string | number> = {}
  const raw = isRecord(answer.params) ? answer.params : {}
  for (const key of Object.keys(raw)) {
    const value = raw[key]
    if (typeof value === 'string' || (typeof value === 'number' && isFinite(value))) {
      given[key] = value
    }
  }
  const params: Record<string, string | number> = { ...given, method }
  const missing: string[] = []
  spec.message.replace(PLACEHOLDER, (whole: string, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name) && missing.indexOf(name) < 0) {
      missing.push(name)
    }
    return whole
  })
  if (missing.length > 0) {
    return `${plugin}.${id} needs a value for ${missing.map(name => `{${name}}`).join(', ')}.`
  }
  return {
    plugin,
    method,
    answer: { kind: 'failure', failure: id, params: given },
    repeat,
    error: () => table.error(id, params),
  }
}

function setAnswer(command: SetPluginAnswerCommand): void {
  const rule = ruleOf(command)
  if (typeof rule === 'string') {
    publishAnswers({ refused: rule })
    return
  }
  // One answer per method: a new one replaces the one before.
  rules = rules
    .filter(item => item.plugin !== rule.plugin || item.method !== rule.method)
    .concat([rule])
  publishAnswers({})
}

function clearAnswers(plugin: unknown, method: unknown): void {
  rules = rules.filter(
    rule =>
      (typeof plugin === 'string' && rule.plugin !== plugin) ||
      (typeof method === 'string' && rule.method !== method),
  )
  publishAnswers({})
}

// The handlers exist from load in a development build, so a tool can set an
// answer before the app's first call.
function install(): void {
  if (stopCommands !== undefined) return
  const stops = [
    onDevtoolsCommand('setPluginAnswer', setAnswer),
    onDevtoolsCommand('clearPluginAnswers', command =>
      clearAnswers(command.plugin, command.method),
    ),
    onDevtoolsCommand('requestFailures', () => {
      publishTables()
      publishAnswers({})
    }),
  ]
  stopCommands = () => stops.forEach(stop => stop())
}

if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  install()
}
