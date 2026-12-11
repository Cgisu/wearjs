import * as fs from 'fs'
import * as path from 'path'
import { emitDevtools, onDevtoolsCommand, resetDevtools } from './hook'
import type { DevtoolsEvent, RequestEvent } from './protocol'
import {
  FETCH_FAILURE_CODES,
  MAX_REQUEST_BODY_TEXT,
  NETWORK_POLICY_PREFIX,
  fetchFailure,
} from './requests'

const g = globalThis as {
  __WEAR_DEV__?: boolean
  __WEAR_DEVTOOLS__?: { subscribe(listener: (event: DevtoolsEvent) => void): () => void }
  fetch?: unknown
}
const nodeFetch = g.fetch

/** The shells' native sources, read as text. */
const native = (file: string): string =>
  fs.readFileSync(path.join(__dirname, '..', '..', '..', 'cli', 'native', file), 'utf8')

/** A watch's response: the shape bootstrap.js resolves a fetch with. */
const watchResponse = (status: number, body: string) => ({
  ok: status >= 200 && status < 300,
  status,
  text: () => Promise.resolve(body),
  json: () => Promise.resolve(JSON.parse(body)),
})

/** Install `fake` as the global fetch, attach the hook, and collect the request events. */
const traced = (fake: unknown): RequestEvent[] => {
  g.fetch = fake
  g.__WEAR_DEV__ = true
  onDevtoolsCommand('requestSnapshot', () => undefined)
  const events: RequestEvent[] = []
  g.__WEAR_DEVTOOLS__?.subscribe(event => {
    if (event.type === 'request') {
      events.push(event)
    }
  })
  return events
}

const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
  resetDevtools()
  delete g.__WEAR_DEV__
  g.fetch = nodeFetch
})

describe('the kind of a fetch failure', () => {
  it('reads a refusal of the network policy and its reason', () => {
    expect(
      fetchFailure(`${NETWORK_POLICY_PREFIX}host api.example.org is not in network.allow`),
    ).toEqual({
      code: 'BLOCKED',
      refused: 'host api.example.org is not in network.allow',
    })
    expect(fetchFailure('blocked by network policy: only https URLs are allowed')).toEqual({
      code: 'BLOCKED',
      refused: 'only https URLs are allowed',
    })
  })

  it('reads the shells’ other messages, and anything else as a network error', () => {
    expect(fetchFailure('too many redirects')).toEqual({ code: 'TOO_MANY_REDIRECTS' })
    expect(fetchFailure('response body exceeds the 8 MB fetch limit')).toEqual({
      code: 'TOO_LARGE',
    })
    expect(fetchFailure('response body exceeds the 10 bytes fetch limit')).toEqual({
      code: 'TOO_LARGE',
    })
    expect(fetchFailure('invalid URL')).toEqual({ code: 'INVALID_URL' })
    expect(fetchFailure('The request timed out.')).toEqual({ code: 'NETWORK_ERROR' })
    expect(Object.values(FETCH_FAILURE_CODES)).toEqual([
      'BLOCKED',
      'TOO_MANY_REDIRECTS',
      'TOO_LARGE',
      'INVALID_URL',
      'NETWORK_ERROR',
    ])
  })

  it('matches the messages the shells reject a fetch with', () => {
    const swift = native('watchos/Sources/WearRuntime.swift')
    const kotlin = native('wearos/main/WearRuntime.kt')
    for (const source of [swift, kotlin]) {
      expect(source).toContain('"blocked by network policy: ')
    }
    // The redirect step is the policy's.
    expect(native('watchos/Sources/WearPolicy.swift')).toContain('.refuse("too many redirects")')
    expect(native('wearos/main/WearPolicy.kt')).toContain('return "too many redirects"')
    expect(swift).toContain('fetchDone(id, 0, "", "invalid URL", generation: generation)')
    expect(native('watchos/Sources/WearPolicy.swift')).toContain(
      'return "response body exceeds the \\(size) fetch limit"',
    )
    expect(native('wearos/main/WearPolicy.kt')).toContain(
      'return "response body exceeds the $size fetch limit"',
    )
  })
})

describe('the trace of fetch in a development build', () => {
  it('publishes a request and its answer, and leaves the answer to the app as it was', async () => {
    const answer = watchResponse(201, '{"id":7,"name":"é"}')
    const calls: unknown[][] = []
    const events = traced((...args: unknown[]) => {
      calls.push(args)
      return Promise.resolve(answer)
    })
    const fetch = g.fetch as (url: string, init?: object) => Promise<unknown>
    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret', 'X-Count': 2 },
      body: '{"name":"é"}',
    }
    const response = await fetch('https://api.example.com/items?user=ada', init)
    await settle()
    expect(response).toBe(answer)
    expect(calls).toEqual([['https://api.example.com/items?user=ada', init]])
    expect(events).toEqual([
      {
        type: 'request',
        phase: 'request',
        id: 1,
        method: 'POST',
        url: 'https://api.example.com/items?user=ada',
        headers: {
          'Content-Type': 'application/json',
          Authorization: '[redacted]',
          'X-Count': '2',
        },
        body: '{"name":"é"}',
        requestBytes: 13,
        at: expect.any(Number),
      },
      {
        type: 'request',
        phase: 'response',
        id: 1,
        method: 'POST',
        url: 'https://api.example.com/items?user=ada',
        status: 201,
        responseBytes: 20,
        durationMs: expect.any(Number),
        at: expect.any(Number),
      },
    ])
  })

  it('publishes a refusal with its kind and reason, and the app sees the same rejection', async () => {
    const refusal = new Error('blocked by network policy: host evil.test is not in network.allow')
    const events = traced(() => Promise.reject(refusal))
    const fetch = g.fetch as (url: string) => Promise<unknown>
    await expect(fetch('https://evil.test/')).rejects.toBe(refusal)
    await settle()
    expect(events[1]).toEqual({
      type: 'request',
      phase: 'response',
      id: 1,
      method: 'GET',
      url: 'https://evil.test/',
      durationMs: expect.any(Number),
      error: 'blocked by network policy: host evil.test is not in network.allow',
      code: 'BLOCKED',
      refused: 'host evil.test is not in network.allow',
      at: expect.any(Number),
    })
  })

  it('measures a browser response on a copy, so the app reads the body itself', async () => {
    const events = traced(() => Promise.resolve(new Response('hello', { status: 404 })))
    const fetch = g.fetch as (url: string) => Promise<Response>
    const response = await fetch('http://localhost:3000/missing')
    expect(await response.text()).toBe('hello')
    await settle()
    expect(events[1]).toMatchObject({ phase: 'response', status: 404, responseBytes: 5 })
  })

  it('clips a long text body, names a body of another kind, and takes the method and headers of a request object', async () => {
    const events = traced(() => Promise.resolve(watchResponse(200, '')))
    const fetch = g.fetch as (input: unknown, init?: object) => Promise<unknown>
    await fetch('https://a.test/', { method: 'PUT', body: 'x'.repeat(MAX_REQUEST_BODY_TEXT + 5) })
    await fetch('https://a.test/', { method: 'PUT', body: new Blob(['x']) })
    await fetch(
      new Request('https://a.test/r', {
        method: 'DELETE',
        headers: [['Authorization', 'Basic a2V5']],
      }),
    )
    await settle()
    const requests = events.filter(event => event.phase === 'request')
    expect(requests[0].body).toHaveLength(MAX_REQUEST_BODY_TEXT)
    expect(requests[0].requestBytes).toBe(MAX_REQUEST_BODY_TEXT + 5)
    expect(requests[1].body).toBe('[Blob]')
    expect(requests[1].requestBytes).toBeUndefined()
    expect(requests[2]).toMatchObject({
      method: 'DELETE',
      url: 'https://a.test/r',
      headers: { authorization: '[redacted]' },
    })
  })

  it('publishes a call that throws before it returns a promise, and throws the same error', () => {
    const thrown = new TypeError('Failed to parse URL')
    const events = traced(() => {
      throw thrown
    })
    expect(() => (g.fetch as (url: string) => unknown)('::')).toThrow(thrown)
    expect(events.map(event => event.phase)).toEqual(['request', 'response'])
    expect(events[1]).toMatchObject({ error: 'Failed to parse URL', code: 'NETWORK_ERROR' })
  })

  it('makes the call once when the trace cannot read its arguments', async () => {
    let made = 0
    const events = traced(() => {
      made++
      return Promise.resolve(watchResponse(200, ''))
    })
    const headers = {}
    Object.defineProperty(headers, 'X-Broken', {
      enumerable: true,
      get() {
        throw new Error('unreadable')
      },
    })
    await (g.fetch as (url: string, init: object) => Promise<unknown>)('https://a.test/', {
      headers,
    })
    expect(made).toBe(1)
    expect(events).toEqual([])
  })

  it('wraps the global once, and again when a host replaced it', async () => {
    const first = vi.fn(() => Promise.resolve(watchResponse(200, '')))
    const events = traced(first)
    const wrapper = g.fetch
    emitDevtools({ type: 'log', level: 'info', message: 'again' })
    expect(g.fetch).toBe(wrapper)
    const second = vi.fn(() => Promise.resolve(watchResponse(204, '')))
    g.fetch = second
    emitDevtools({ type: 'log', level: 'info', message: 'again' })
    expect(g.fetch).not.toBe(second)
    await (g.fetch as (url: string) => Promise<unknown>)('https://a.test/')
    await settle()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(events.map(event => event.phase)).toEqual(['request', 'response'])
    resetDevtools()
    expect(g.fetch).toBe(second)
  })

  it('leaves fetch alone outside a development build', () => {
    const fake = vi.fn()
    g.fetch = fake
    onDevtoolsCommand('requestSnapshot', () => undefined)
    emitDevtools({ type: 'log', level: 'info', message: 'x' })
    expect(g.fetch).toBe(fake)
  })
})
