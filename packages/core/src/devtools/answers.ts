import { WearError } from '../errors'
import { BRIDGE_FAILURES, type FailureTable } from '../failures'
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
 * API). An answered call is settled there, and its request never reaches the
 * shell or the development fallback.
 */

/** A watch platform, whose shell answers bridge calls. */
export type ShellPlatform = 'watchos' | 'wearos'

/**
 * The answer of a permission request that the user denies, for every
 * permission the request asks for: the call resolves with the data the
 * shells send for a denial, and does not reject.
 */
export interface PermissionDenial {
  /** The data a shell answers the bridge call with, from the call's arguments. */
  bridge(args: unknown): unknown
  /**
   * In the browser preview: the result of the plugin's call, from its first
   * argument. `fallback` is the object the plugin's development entry made;
   * the plugin records the denial there, so that its later calls agree.
   */
  preview(fallback: unknown, args: unknown): unknown
  /** The platforms whose shell can answer so; every watch platform when absent. */
  platforms?: readonly ShellPlatform[]
}

/** What a plugin tells the developer tools about itself; see {@link describePlugin}. */
export interface PluginDescription {
  /** The plugin's failure table; its `plugin` names the plugin. */
  failures: FailureTable<string>
  /**
   * The capability of `wear.config.json` that turns the plugin on, for a
   * plugin the CLI knows (`health`). A shell answers a call of a plugin whose
   * capability is off with `DISABLED`, a message that names this setting, and
   * has a handler for it when the capability is on, so it never answers it
   * with `NOT_IMPLEMENTED`.
   */
  capability?: string
  /** Answers of permission requests the user denies, by method (`requestPermissions`). */
  denials?: Readonly<Record<string, PermissionDenial>>
}

/** What an answer the tools hold does to the call it answers. */
export type TakenAnswer =
  { kind: 'reject'; error: WearError } | { kind: 'deny'; denial: PermissionDenial }

interface Rule {
  plugin: string
  method: string
  answer: PluginAnswer
  repeat: boolean
  /** What the call gets; checked when the rule was set, so it does not throw. */
  take(): TakenAnswer
}

// Plain literals, so a release bundle that keeps this module for its load-time
// code keeps nothing of it.
let descriptions: PluginDescription[] = []
let plugins: string[] = []
let rules: Rule[] = []
let stopCommands: (() => void) | undefined

/**
 * Tell the developer tools about a plugin: its failure table, the capability
 * that turns it on, and the answer of a permission request the user denies.
 * The tools then answer the plugin's calls with one of its failures, with a
 * failure of the shell, or with every permission denied. A plugin calls this
 * at load in development builds:
 *
 * ```ts
 * declare const __WEAR_DEV__: unknown
 * if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
 *   describePlugin({ failures: MY_FAILURES })
 * }
 * ```
 *
 * Written out in place like this, the check leaves the description out of a
 * release bundle. A no-op unless developer tools are enabled; a second
 * description of the same plugin replaces the first.
 */
export function describePlugin(description: PluginDescription): void {
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    install()
    const plugin = description.failures.plugin
    descriptions = descriptions.filter(item => item.failures.plugin !== plugin)
    descriptions.push(description)
    notePlugin(plugin)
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
 * The answer the tools set for the next call of `plugin.method`, if any. An
 * answer of the next call only is used up by this call. Development builds
 * only; the callers guard it as well.
 */
export function takeAnswer(plugin: string, method: string): TakenAnswer | undefined {
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    return take(plugin, method)
  }
  return undefined
}

function take(plugin: string, method: string): TakenAnswer | undefined {
  let index = -1
  for (let i = 0; i < rules.length; i++) {
    if (rules[i].plugin === plugin && rules[i].method === method) index = i
  }
  if (index < 0) return undefined
  const rule = rules[index]
  const taken = rule.take()
  if (!rule.repeat) {
    rules = rules.slice(0, index).concat(rules.slice(index + 1))
    publishAnswers({
      used:
        taken.kind === 'reject' ? { plugin, method, code: taken.error.code } : { plugin, method },
    })
  }
  return taken
}

/** Forget every description, plugin and answer, and the command handlers (tests, after `resetDevtools`). */
export function resetPluginAnswers(): void {
  stopCommands?.()
  stopCommands = undefined
  descriptions = []
  plugins = []
  rules = []
}

const descriptionOf = (plugin: string): PluginDescription | undefined => {
  for (const description of descriptions) {
    if (description.failures.plugin === plugin) return description
  }
  return undefined
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g
const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

const PLATFORM_NAMES: Record<string, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/** The failures of the shell that answer a call of any plugin, from `BRIDGE_FAILURES`. */
const SHELL_FAILURES = ['disabled', 'notImplemented'] as const
type ShellFailure = (typeof SHELL_FAILURES)[number]

/** The setting a `DISABLED` message names, as the shells' generated map holds it. */
const capabilitySetting = (key: string): string => `"capabilities": { "${key}": true }`

const describeRule = (rule: Rule): PluginAnswerRule => {
  const taken = rule.take()
  const base = {
    plugin: rule.plugin,
    method: rule.method,
    answer: rule.answer,
    repeat: rule.repeat,
  }
  return taken.kind === 'reject'
    ? { ...base, code: taken.error.code, message: taken.error.message }
    : base
}

interface AnswersNote {
  refused?: string
  used?: { plugin: string; method: string; code?: string }
}

function publishAnswers(note: AnswersNote): void {
  emitDevtools({ type: 'pluginAnswers', answers: rules.map(describeRule), ...note })
}

const entriesOf = (table: FailureTable<string>, ids: readonly string[]): FailureTableEntry[] =>
  ids.map(id => ({
    id,
    code: table.specs[id].code,
    message: table.specs[id].message,
    sites: table.specs[id].sites.slice(),
  }))

function publishTables(): void {
  emitDevtools({
    type: 'failureTables',
    tables: descriptions.map(description => ({
      plugin: description.failures.plugin,
      failures: entriesOf(description.failures, Object.keys(description.failures.specs)),
      ...(description.capability === undefined ? {} : { capability: description.capability }),
      denials: Object.keys(description.denials ?? {}).map(method => ({
        method,
        platforms: ((description.denials ?? {})[method].platforms ?? ['watchos', 'wearos']).slice(),
      })),
    })),
    shell: entriesOf(BRIDGE_FAILURES as FailureTable<string>, SHELL_FAILURES),
    plugins: plugins.slice(),
    platform: getPlatform(),
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isName = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(value)

/** The values a command gives for placeholders: strings and finite numbers. */
const paramsOf = (value: unknown): Record<string, string | number> => {
  const given: Record<string, string | number> = {}
  const raw = isRecord(value) ? value : {}
  for (const key of Object.keys(raw)) {
    const item = raw[key]
    if (typeof item === 'string' || (typeof item === 'number' && isFinite(item))) {
      given[key] = item
    }
  }
  return given
}

/** The placeholders of `message` that `params` has no value for. */
const missingParams = (message: string, params: Record<string, string | number>): string[] => {
  const missing: string[] = []
  message.replace(PLACEHOLDER, (whole: string, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name) && missing.indexOf(name) < 0) {
      missing.push(name)
    }
    return whole
  })
  return missing
}

const needs = (what: string, missing: string[]): string =>
  `${what} needs a value for ${missing.map(name => `{${name}}`).join(', ')}.`

/** A failure of the plugin's own table: an entry a shell raises, of this method. */
function tableRule(
  plugin: string,
  method: string,
  answer: Record<string, unknown>,
  description: PluginDescription | undefined,
): Omit<Rule, 'repeat'> | string {
  if (typeof answer.failure !== 'string') return 'The failure of the answer is missing.'
  if (description === undefined) {
    return `${plugin} has no failure table in this app, so only a failure of the shell can answer its calls.`
  }
  const table = description.failures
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
  const given = paramsOf(answer.params)
  const params: Record<string, string | number> = { ...given, method }
  const missing = missingParams(spec.message, params)
  if (missing.length > 0) return needs(`${plugin}.${id}`, missing)
  return {
    plugin,
    method,
    answer: { kind: 'failure', failure: id, params: given },
    take: () => ({ kind: 'reject', error: table.error(id, params) }),
  }
}

/**
 * A failure the shell itself raises for a call of a plugin, with the
 * shell's own message: `DISABLED` for a plugin whose capability is off, and
 * `NOT_IMPLEMENTED` for a plugin of the app without a handler. A built-in
 * plugin (one with a capability) is answered with `DISABLED` or by its
 * handler, never with `NOT_IMPLEMENTED`.
 */
function shellRule(
  plugin: string,
  method: string,
  answer: Record<string, unknown>,
  description: PluginDescription | undefined,
): Omit<Rule, 'repeat'> | string {
  const id = answer.failure
  if (typeof id !== 'string' || SHELL_FAILURES.indexOf(id as ShellFailure) < 0) {
    return `The shell has no failure "${String(id)}" that answers a plugin call; it has disabled and notImplemented.`
  }
  const given = paramsOf(answer.params)
  const params: Record<string, string | number> = { plugin, method }
  if (id === 'disabled') {
    if (description?.capability === undefined) {
      return `${plugin} has no capability in wear.config.json, so no shell answers its calls with DISABLED.`
    }
    params.setting = capabilitySetting(description.capability)
  } else {
    if (description?.capability !== undefined) {
      return `${plugin} is a built-in plugin: a shell answers its calls with its handler or with DISABLED, never with NOT_IMPLEMENTED.`
    }
    const platform = getPlatform()
    const named = platform === 'dev' ? given.platform : platform
    if (named !== 'watchos' && named !== 'wearos') {
      return 'In the browser preview, notImplemented needs {platform}: watchos or wearos.'
    }
    params.platform = named
  }
  const kept: Record<string, string | number> =
    id === 'notImplemented' ? { platform: params.platform } : {}
  return {
    plugin,
    method,
    answer: { kind: 'shellFailure', failure: id as ShellFailure, params: kept },
    take: () => ({
      kind: 'reject',
      error: (BRIDGE_FAILURES as FailureTable<string>).error(id, params),
    }),
  }
}

/** Every permission the request asks for denied, for a method the plugin describes. */
function denialRule(
  plugin: string,
  method: string,
  description: PluginDescription | undefined,
): Omit<Rule, 'repeat'> | string {
  const denial = description?.denials?.[method]
  if (denial === undefined) {
    return `${plugin}.${method} is not a permission request the plugin describes, so it cannot be answered with permissions denied.`
  }
  const platform = getPlatform()
  if (
    platform !== 'dev' &&
    denial.platforms !== undefined &&
    denial.platforms.indexOf(platform) < 0
  ) {
    return `${plugin}.${method} is not answered with permissions denied on ${PLATFORM_NAMES[platform] ?? platform}.`
  }
  return {
    plugin,
    method,
    answer: { kind: 'permissionsDenied' },
    take: () => ({ kind: 'deny', denial }),
  }
}

/**
 * The rule a command asks for, or the reason it is refused. Every answer
 * must be one a shell gives: an entry of the plugin's table that the shell
 * of this platform raises, of the method it answers; a failure of the shell
 * with its own message; or the denial of a permission request the plugin
 * describes. A placeholder of a message needs a value.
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
  if (!isRecord(answer)) return 'The answer is missing.'
  const description = descriptionOf(plugin)
  const rule =
    answer.kind === 'failure'
      ? tableRule(plugin, method, answer, description)
      : answer.kind === 'shellFailure'
        ? shellRule(plugin, method, answer, description)
        : answer.kind === 'permissionsDenied'
          ? denialRule(plugin, method, description)
          : 'The answer is none of a failure of the plugin, a failure of the shell, or permissions denied.'
  return typeof rule === 'string' ? rule : { ...rule, repeat: command.repeat === true }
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
