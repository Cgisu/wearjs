import type { RequestEvent } from '@wearjs/core/devtools'
import {
  filterRequests,
  requestFailureCount,
  requestStatus,
  requestStatusText,
  shortUrl,
} from './requests'
import { createSession } from './session'

const request = (id: number, url: string, at: number, extra: Partial<RequestEvent> = {}) =>
  ({ type: 'request', phase: 'request', id, method: 'GET', url, at, ...extra }) as RequestEvent
const response = (id: number, url: string, at: number, extra: Partial<RequestEvent> = {}) =>
  ({ type: 'request', phase: 'response', id, method: 'GET', url, at, ...extra }) as RequestEvent

const REFUSAL = {
  error: 'blocked by network policy: host evil.test is not in network.allow',
  code: 'BLOCKED',
  refused: 'host evil.test is not in network.allow',
}

describe('requests in the session', () => {
  it('pairs a response with its request and keeps what each phase carries', () => {
    const session = createSession()
    session.pushAll([
      request(1, 'https://api.example.com/items', 10, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: '[redacted]', Count: 2 as never },
        body: '{"a":1}',
        requestBytes: 7,
      }),
      request(2, 'https://evil.test/', 11),
      response(1, 'https://api.example.com/items', 30, {
        status: 201,
        responseBytes: 120,
        durationMs: 20,
      }),
      response(2, 'https://evil.test/', 12, { ...REFUSAL, durationMs: 1, status: 0 }),
    ])
    const { entries, pending } = session.snapshot.requests
    expect(pending).toBe(0)
    expect(entries).toEqual([
      {
        key: expect.any(Number),
        callId: 1,
        method: 'POST',
        url: 'https://api.example.com/items',
        headers: { Accept: 'application/json', Authorization: '[redacted]' },
        body: '{"a":1}',
        requestBytes: 7,
        status: 201,
        responseBytes: 120,
        durationMs: 20,
        pending: false,
        at: 10,
      },
      {
        key: expect.any(Number),
        callId: 2,
        method: 'GET',
        url: 'https://evil.test/',
        durationMs: 1,
        ...REFUSAL,
        pending: false,
        at: 11,
      },
    ])
  })

  it('counts the pending calls and lists a response whose request is gone on its own', () => {
    const session = createSession()
    session.push(request(1, 'https://a.test/', 1))
    expect(session.snapshot.requests.pending).toBe(1)
    session.push(response(7, 'https://b.test/', 2, { status: 200 }))
    expect(session.snapshot.requests.entries.map(entry => [entry.callId, entry.pending])).toEqual([
      [1, true],
      [7, false],
    ])
  })

  it('settles the latest pending call of an id, as ids start again after a reload', () => {
    const session = createSession()
    session.pushAll([
      request(1, 'https://a.test/old', 1),
      response(1, 'https://a.test/old', 2, { status: 200 }),
      request(1, 'https://a.test/new', 3),
      response(1, 'https://a.test/new', 4, { status: 404 }),
    ])
    expect(session.snapshot.requests.entries.map(entry => [entry.url, entry.status])).toEqual([
      ['https://a.test/old', 200],
      ['https://a.test/new', 404],
    ])
    expect(new Set(session.snapshot.requests.entries.map(entry => entry.key)).size).toBe(2)
  })

  it('keeps as many calls as the limit, and Clear keeps the pending ones', () => {
    const session = createSession({ limits: { requests: 2 } })
    for (let id = 1; id <= 3; id++) {
      session.push(request(id, `https://a.test/${id}`, id))
      session.push(response(id, `https://a.test/${id}`, id, { status: 200 }))
    }
    session.push(request(4, 'https://a.test/4', 4))
    expect(session.snapshot.requests.entries.map(entry => entry.callId)).toEqual([3, 4])
    expect(session.events().filter(event => event.type === 'request')).toHaveLength(4)
    session.clear('requests')
    expect(session.snapshot.requests.entries.map(entry => entry.callId)).toEqual([4])
    expect(session.events().filter(event => event.type === 'request')).toEqual([
      request(4, 'https://a.test/4', 4),
    ])
  })
})

describe('the requests of the app', () => {
  const session = createSession()
  session.pushAll([
    request(1, 'https://api.example.com/items?page=2', 1),
    response(1, 'https://api.example.com/items?page=2', 2, { status: 200 }),
    request(2, 'https://api.example.com/missing', 3),
    response(2, 'https://api.example.com/missing', 4, { status: 404 }),
    request(3, 'https://evil.test/', 5),
    response(3, 'https://evil.test/', 6, REFUSAL),
    request(4, 'https://api.example.com/big', 7),
    response(4, 'https://api.example.com/big', 8, {
      error: 'response body exceeds the 8 MB fetch limit',
      code: 'TOO_LARGE',
    }),
    request(5, 'http://localhost:3000/slow', 9, { method: 'PUT' }),
  ])
  const entries = session.snapshot.requests.entries

  it('names where each call stands', () => {
    expect(entries.map(requestStatus)).toEqual(['ok', 'http-error', 'refused', 'failed', 'pending'])
    expect(entries.map(requestStatusText)).toEqual(['200', '404', 'refused', 'failed', 'pending'])
  })

  it('filters by kind and text, newest first', () => {
    const urls = (kind: 'all' | 'failed' | 'refused' | 'pending', text = '') =>
      filterRequests(entries, { kind, text }).map(entry => entry.callId)
    expect(urls('all')).toEqual([5, 4, 3, 2, 1])
    expect(urls('failed')).toEqual([4, 3, 2])
    expect(urls('refused')).toEqual([3])
    expect(urls('pending')).toEqual([5])
    expect(urls('all', 'put')).toEqual([5])
    expect(urls('all', 'TOO_large')).toEqual([4])
    expect(urls('all', 'page=2')).toEqual([1])
    expect(urls('failed', '404')).toEqual([2])
  })

  it('counts the failed and refused calls for the badge, not a status of 400 or more', () => {
    expect(requestFailureCount(entries)).toBe(2)
  })

  it('shows the host and path of a URL in the list', () => {
    expect(shortUrl('https://api.example.com/items?page=2#top')).toBe('api.example.com/items')
    expect(shortUrl('https://user:pw@api.example.com')).toBe('api.example.com/')
    expect(shortUrl('http://localhost:3000/x')).toBe('localhost:3000/x')
    expect(shortUrl('/relative')).toBe('/relative')
  })
})
