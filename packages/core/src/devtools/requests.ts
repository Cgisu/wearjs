import type { RequestEvent } from './protocol'
import { utf8Length } from '../utf8'

/**
 * The start of the message a `fetch` that the network policy refused rejects
 * with, on a watch and in the browser preview; the reason follows it.
 */
export const NETWORK_POLICY_PREFIX = 'blocked by network policy: '

/**
 * The kinds of a failed `fetch` in the developer tools (`RequestEvent.code`).
 * A shell rejects a `fetch` with a message and no code, so the tools read the
 * kind from the message.
 */
export const FETCH_FAILURE_CODES = {
  /** The network policy refused the URL or a redirect: `blocked by network policy: <reason>`. */
  blocked: 'BLOCKED',
  /** A sixth redirect: `too many redirects`. */
  redirects: 'TOO_MANY_REDIRECTS',
  /** A response body over the limit: `response body exceeds the 8 MB fetch limit`. */
  bodyLimit: 'TOO_LARGE',
  /** A URL the platform cannot parse: `invalid URL` (watchOS and the preview). */
  invalidUrl: 'INVALID_URL',
  /** Any other failure, with the platform's own message. */
  network: 'NETWORK_ERROR',
} as const

export type FetchFailureCode = (typeof FETCH_FAILURE_CODES)[keyof typeof FETCH_FAILURE_CODES]

const TOO_LARGE = /^response body exceeds the .+ fetch limit$/

/** The kind of a `fetch` failure with `message`, and the policy's reason when it is a refusal. */
export function fetchFailure(message: string): { code: FetchFailureCode; refused?: string } {
  if (message.indexOf(NETWORK_POLICY_PREFIX) === 0) {
    return {
      code: FETCH_FAILURE_CODES.blocked,
      refused: message.slice(NETWORK_POLICY_PREFIX.length),
    }
  }
  if (message === 'too many redirects') {
    return { code: FETCH_FAILURE_CODES.redirects }
  }
  if (TOO_LARGE.test(message)) {
    return { code: FETCH_FAILURE_CODES.bodyLimit }
  }
  if (message === 'invalid URL') {
    return { code: FETCH_FAILURE_CODES.invalidUrl }
  }
  return { code: FETCH_FAILURE_CODES.network }
}

/** The longest text body a request event carries, in characters. */
export const MAX_REQUEST_BODY_TEXT = 2000
/** The most headers a request event carries, and the longest value, in characters. */
const MAX_HEADERS = 50
const MAX_HEADER_TEXT = 500
/** Headers whose values a request event never carries. */
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization']
const REDACTED = '[redacted]'

type FetchFunction = (input: unknown, init?: unknown) => unknown
type RequestEventInput = Omit<RequestEvent, 'at'>

interface FetchCapture {
  original: FetchFunction
  wrapper: FetchFunction
}

let capture: FetchCapture | undefined
let lastId = 0

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const clip = (text: string, limit: number): string =>
  text.length > limit ? text.slice(0, limit) : text

/** The URL of a `fetch` call: a string, a `Request`'s `url`, or the text of a `URL`. */
function urlOf(input: unknown): string {
  if (typeof input === 'string') {
    return input
  }
  if (isObject(input) && typeof input.url === 'string') {
    return input.url
  }
  return String(input)
}

/** The headers of `init` (an object, a list of pairs, or a `Headers`) as text, credentials redacted. */
function headersOf(source: unknown): Record<string, string> | undefined {
  if (!isObject(source)) {
    return undefined
  }
  const out: Record<string, string> = {}
  let count = 0
  const add = (name: unknown, value: unknown): void => {
    if (count >= MAX_HEADERS || value === undefined || value === null) {
      return
    }
    const key = String(name)
    out[key] =
      CREDENTIAL_HEADERS.indexOf(key.toLowerCase()) === -1
        ? clip(String(value), MAX_HEADER_TEXT)
        : REDACTED
    count++
  }
  if (Array.isArray(source)) {
    for (const pair of source) {
      if (Array.isArray(pair)) {
        add(pair[0], pair[1])
      }
    }
  } else if (typeof source.forEach === 'function' && typeof source.get === 'function') {
    ;(source.forEach as (fn: (value: unknown, name: unknown) => void) => void).call(
      source,
      (value, name) => add(name, value),
    )
  } else {
    for (const name of Object.keys(source)) {
      add(name, source[name])
    }
  }
  return count > 0 ? out : undefined
}

/** The body of a request: its text, clipped, with its size; or the kind of another body. */
function bodyOf(body: unknown): { body?: string; requestBytes?: number } {
  if (body === undefined || body === null) {
    return {}
  }
  const text =
    typeof body === 'string'
      ? body
      : typeof URLSearchParams === 'function' && body instanceof URLSearchParams
        ? String(body)
        : undefined
  if (text === undefined) {
    return { body: `[${Object.prototype.toString.call(body).slice(8, -1)}]` }
  }
  return { body: clip(text, MAX_REQUEST_BODY_TEXT), requestBytes: utf8Length(text) }
}

/** The size of a response's body in bytes, without using up the body the app reads. */
function responseBytes(response: unknown): Promise<number | undefined> {
  try {
    if (!isObject(response)) {
      return Promise.resolve(undefined)
    }
    // A browser's response gives its body once: the copy is read instead.
    if (typeof response.clone === 'function') {
      const copy = (response.clone as () => unknown).call(response)
      if (isObject(copy) && typeof copy.arrayBuffer === 'function') {
        return (copy.arrayBuffer as () => Promise<{ byteLength: number }>)
          .call(copy)
          .then(buffer => buffer.byteLength)
      }
    }
    // The response bootstrap.js makes returns its body at every text() call.
    if (typeof response.text === 'function') {
      return Promise.resolve((response.text as () => unknown).call(response)).then(text =>
        typeof text === 'string' ? utf8Length(text) : undefined,
      )
    }
  } catch {
    // The size is left out.
  }
  return Promise.resolve(undefined)
}

const messageOf = (error: unknown): string =>
  isObject(error) && typeof error.message === 'string' ? error.message : String(error)

/** One traced call: what publishes its response. Neither throws. */
interface Trace {
  /** The call resolved with `response`. */
  answered(response: unknown): void
  /** The call threw, or its promise rejected. */
  fail(error: unknown): void
}

/** Publish the request of a call and return what publishes its response. */
function begin(emit: (event: RequestEventInput) => void, input: unknown, init: unknown): Trace {
  const id = ++lastId
  const started = Date.now()
  const options = isObject(init) ? init : {}
  const request = isObject(input) && typeof input.url === 'string' ? input : {}
  const method = String(options.method ?? request.method ?? 'GET')
  const url = urlOf(input)
  const headers = headersOf(options.headers ?? request.headers)
  emit({
    type: 'request',
    phase: 'request',
    id,
    method,
    url,
    ...(headers ? { headers } : {}),
    ...bodyOf(options.body),
  })
  return {
    answered(response) {
      try {
        const durationMs = Date.now() - started
        const status =
          isObject(response) && typeof response.status === 'number' ? response.status : undefined
        const settle = (bytes: number | undefined): void =>
          emit({
            type: 'request',
            phase: 'response',
            id,
            method,
            url,
            ...(status === undefined ? {} : { status }),
            ...(bytes === undefined ? {} : { responseBytes: bytes }),
            durationMs,
          })
        responseBytes(response).then(settle, () => settle(undefined))
      } catch {
        // The response goes untraced.
      }
    },
    fail(error) {
      try {
        const message = messageOf(error)
        emit({
          type: 'request',
          phase: 'response',
          id,
          method,
          url,
          durationMs: Date.now() - started,
          error: message,
          ...fetchFailure(message),
        })
      } catch {
        // The failure goes untraced.
      }
    },
  }
}

/**
 * Trace the calls of the global `fetch` as `request` events: wrap the
 * function that is there now, and again when a host replaced it since. The
 * app's call is made once, with its arguments; the app receives a promise that
 * settles as the call's does, so an unhandled rejection stays unhandled. A
 * failure of the tracing leaves the call alone. Without a global `fetch`
 * nothing happens.
 */
export function captureFetch(emit: (event: RequestEventInput) => void): void {
  const host = globalThis as { fetch?: unknown }
  const current = host.fetch
  if (typeof current !== 'function' || (capture && current === capture.wrapper)) {
    return
  }
  const original = current as FetchFunction
  const wrapper: FetchFunction = (input, init) => {
    let trace: Trace | undefined
    try {
      trace = begin(emit, input, init)
    } catch {
      trace = undefined
    }
    let result: unknown
    try {
      result = original(input, init)
    } catch (error) {
      trace?.fail(error)
      throw error
    }
    if (!trace || !isObject(result) || typeof result.then !== 'function') {
      return result
    }
    const traced = trace
    return (result as unknown as Promise<unknown>).then(
      response => {
        traced.answered(response)
        return response
      },
      (error: unknown) => {
        traced.fail(error)
        throw error
      },
    )
  }
  capture = { original, wrapper }
  host.fetch = wrapper
}

/** Put the global `fetch` back as it was before `captureFetch`, and count ids from 1 again (tests). */
export function restoreFetch(): void {
  const host = globalThis as { fetch?: unknown }
  if (capture && host.fetch === capture.wrapper) {
    host.fetch = capture.original
  }
  capture = undefined
  lastId = 0
}
