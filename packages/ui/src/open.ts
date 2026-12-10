import { utf8Length } from '@wearjs/core'
import type { DefaultRoutes, ParamsOf, RouteParams, StateUpdate } from './app'
import { has, isRecord } from './snapshot'

/**
 * What became of an open request: its screen was pushed or opened the app
 * (`opened`), it replaced the top screen of the same route (`replaced`),
 * the top screen was already its screen with equal params (`unchanged`),
 * `onOpen` ignored it or it named no place (`ignored`), a guard refused it
 * (`refused`), or it failed its checks (`dropped`).
 */
export type OpenOutcome = 'opened' | 'replaced' | 'unchanged' | 'ignored' | 'refused' | 'dropped'

/**
 * Where an open request came from: a tap on a notification or one of its
 * buttons, a tap on a surface (complication, widget, tile), a URL, an
 * ongoing session, a plugin, the developer tools, the testing kit, or the
 * app's own code (`app.open`).
 */
export type OpenSource =
  'notification' | 'surface' | 'url' | 'session' | 'plugin' | 'devtools' | 'test' | 'script'

// The sources, from one string: shorter in a release bundle than an array.
const SOURCES = 'notification surface url session plugin devtools test script'.split(' ')

/** The version of the raw request a shell hands over. */
export const OPEN_REQUEST_VERSION = 1
/** The largest `params` of a request, in bytes of UTF-8 of its JSON text. */
export const MAX_OPEN_PARAMS_BYTES = 4096
/** The largest `detail` of a request, in bytes of UTF-8 of its JSON text. */
export const MAX_OPEN_DETAIL_BYTES = 8192

/** The params of a request as they arrive, before the screen's `open` checks them. */
export type RawParams = Record<string, unknown>

/**
 * How a screen accepts open requests: `true` for a route without params;
 * otherwise a function that turns the request's raw params into the route's
 * params, or returns `undefined` to refuse the request. A screen without
 * `open` cannot be reached by a request.
 */
export type OpenDeclaration<R, K extends keyof R> = [R[K]] extends [undefined]
  ? true
  : undefined extends R[K]
    ? true | ((raw: RawParams) => Extract<R[K], RouteParams> | undefined)
    : (raw: RawParams) => R[K] | undefined

type OpenTarget<R> = {
  [K in keyof R & string]: { route: K; params: ParamsOf<R, K> }
}[keyof R & string]

/**
 * A request to open the app at a screen, from outside the app's code or from
 * `app.open`, after its checks: the route and its params as the screen's
 * `open` returned them, or no route ("open the app" without a place).
 */
export type OpenRequest<R = DefaultRoutes> = {
  /** Where it came from. */
  source: OpenSource
  /** Facts of the source, as JSON data: for a notification its id, the action id and its data. */
  detail: Record<string, unknown>
  /** `true` when the request opened the app, `false` while the app was running. */
  launch: boolean
} & (OpenTarget<R> | { route?: undefined; params: Record<string, never> })

/** A place in the app: a route and its params, typed against the routes map. */
export type OpenPlace<R = DefaultRoutes> = {
  [K in keyof R & string]: undefined extends R[K]
    ? { route: K; params?: Extract<R[K], RouteParams> }
    : { route: K; params: R[K] }
}[keyof R & string]

/**
 * What `onOpen` returns: nothing or `true` for the default (open the
 * request's route, if it has one), `false` to ignore the request, or a place
 * to open instead.
 */
export type OpenVerdict<R = DefaultRoutes> = void | boolean | OpenPlace<R>

/** What `onOpen` receives besides the request. */
export interface OpenContext<S extends object> {
  /** The state when the hook was called. */
  state: Readonly<S>
  /** The current state, which a `set` since the hook was called has changed. */
  getState(): Readonly<S>
  /** Merge state. */
  set(update: StateUpdate<S>): void
}

/** A request that passed the checks, before `onOpen`. */
export interface CheckedRequest {
  source: OpenSource
  route?: string
  params: RouteParams
  detail: Record<string, unknown>
}

/**
 * The result of the checks: the request, or the number of the reason it was
 * dropped (see `droppedLine`), with its source and route when they are text.
 */
export type OpenCheck =
  { request: CheckedRequest } | { dropped: number; source?: string; route?: string }

/**
 * Defined by the CLI: `false` in release bundles. The texts of the reasons
 * and the names in the warning line are only in other bundles: the check of
 * it is written out where it is used, so the bundler folds it.
 */
declare const __WEAR_DEV__: unknown

// The JSON copy of the object at `key` of the request, or the number of the
// reason it does not fit, counted from `first`: not an object, not JSON,
// larger than `maxBytes`.
const jsonObject = (
  value: unknown,
  maxBytes: number,
  first: number,
): Record<string, unknown> | number => {
  if (value === undefined || value === null) {
    return {}
  }
  if (!isRecord(value)) {
    return first
  }
  let text: string | undefined
  try {
    text = JSON.stringify(value)
  } catch {
    // Not JSON (a cycle, for one).
  }
  return text === undefined
    ? first + 1
    : utf8Length(text) > maxBytes
      ? first + 2
      : (JSON.parse(text) as Record<string, unknown>)
}

/**
 * Checks a raw request against the app, in order: its form (`v`, a known
 * `source`, `params` and `detail` JSON objects within their sizes), its
 * route (a screen of `screens`), and the screen's `open` declaration, whose
 * function turns the raw params into the route's params. Never throws.
 */
export function checkOpenRequest(raw: unknown, screens: Record<string, unknown>): OpenCheck {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      return { dropped: 1 }
    }
  }
  if (!isRecord(value)) {
    return { dropped: 2 }
  }
  const named = value.route
  const source = typeof value.source === 'string' ? value.source : undefined
  const route = typeof named === 'string' ? named : undefined
  const drop = (reason: number): OpenCheck => ({ dropped: reason, source, route })
  if (value.v !== OPEN_REQUEST_VERSION) {
    return drop(3)
  }
  if (source === undefined || SOURCES.indexOf(source) < 0) {
    return drop(4)
  }
  const params = jsonObject(value.params, MAX_OPEN_PARAMS_BYTES, 5)
  if (typeof params === 'number') {
    return drop(params)
  }
  const detail = jsonObject(value.detail, MAX_OPEN_DETAIL_BYTES, 8)
  if (typeof detail === 'number') {
    return drop(detail)
  }
  const request: CheckedRequest = { source: source as OpenSource, detail, params: {} }
  if (named === undefined || named === null) {
    return { request }
  }
  if (route === undefined || !has(screens, route)) {
    return drop(11)
  }
  request.route = route
  // A bare screen function declares nothing.
  const declaration = (screens[route] as { open?: unknown }).open
  if (declaration !== true) {
    if (typeof declaration !== 'function') {
      return drop(12)
    }
    let opened: unknown
    try {
      opened = (declaration as (raw: RawParams) => unknown)(params)
    } catch {
      // A throw refuses the params.
    }
    if (!isRecord(opened)) {
      return drop(13)
    }
    request.params = opened
  }
  return { request }
}

/**
 * The warning line of a dropped request. A release bundle prints the number
 * of the reason; other bundles print its text and the source and route,
 * each as a plain name or `?`.
 */
export function droppedLine(reason: number, source?: string, route?: string): string {
  if (typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false) {
    const sized = (key: string, max: number): string[] => [
      `${key} is not an object`,
      `${key} is not JSON`,
      `${key} is larger than ${max} bytes`,
    ]
    const text = [
      'not JSON',
      'not a request object',
      `version is not ${OPEN_REQUEST_VERSION}`,
      'unknown source',
      ...sized('params', MAX_OPEN_PARAMS_BYTES),
      ...sized('detail', MAX_OPEN_DETAIL_BYTES),
      'unknown route',
      'the screen does not declare open',
      'the screen refused the params',
    ][reason - 1]
    const shown = (name: string | undefined): string =>
      name !== undefined && /^[A-Za-z0-9_.-]{1,64}$/.test(name) ? name : '?'
    return `[wear] open request dropped: ${text} (${shown(source)}${
      route === undefined ? '' : `, ${shown(route)}`
    })`
  }
  return `[wear] open request dropped: reason ${reason}`
}

/** JSON text of a value with the keys of every object in order: equal for equal JSON values. */
export const sortedJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.keys(item)
          .sort()
          .reduce<Record<string, unknown>>((sorted, key) => ((sorted[key] = item[key]), sorted), {})
      : item,
  )
