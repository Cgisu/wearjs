import * as fs from 'fs'
import * as path from 'path'
import {
  LOOPBACK_HOSTS,
  MAX_FETCH_BODY_BYTES,
  NETWORK_POLICY_PREFIX,
  createPolicyFetch,
  fetchLimitMessage,
  hostAllowed,
  networkViolation,
  urlFormViolation,
} from './network'
import { networkPolicyOf, normalizePageOptions } from './page-model'

/** The shells' native sources, read as text. */
const native = (file: string): string =>
  fs.readFileSync(path.join(__dirname, '..', '..', 'cli', 'native', file), 'utf8')

/** A browser response with the URL and the redirect flag a fetch gives it. */
const answer = (
  body: BodyInit | null,
  init: ResponseInit = {},
  where: { url?: string; redirected?: boolean } = {},
): Response => {
  const response = new Response(body, init)
  if (where.url !== undefined) Object.defineProperty(response, 'url', { value: where.url })
  if (where.redirected !== undefined) {
    Object.defineProperty(response, 'redirected', { value: where.redirected })
  }
  return response
}

/** A body that arrives in `count` chunks of `size` bytes and never announces its length. */
const chunked = (count: number, size: number): ReadableStream<Uint8Array> => {
  let sent = 0
  return new ReadableStream({
    pull(controller) {
      if (sent === count) {
        controller.close()
        return
      }
      sent++
      controller.enqueue(new Uint8Array(size))
    },
  })
}

/** The cases every shell is tested with (native/shared/network-policy-cases.json). */
const cases = JSON.parse(native('shared/network-policy-cases.json')) as {
  hosts: { host: string; allow: string[]; allowed: boolean }[]
  forms: { text: string; reason: string | null }[]
  urls: { url: string; allow: string[]; debug: string | null }[]
}

describe('the host rule of network.allow in the preview', () => {
  it.each(cases.hosts)(
    'matches $host with $allow as the shells match',
    ({ host, allow, allowed }) => {
      expect(hostAllowed(host, allow)).toBe(allowed)
    },
  )
})

describe('the forms of URL text the preview refuses, as the shells do', () => {
  it.each(cases.forms)('reads $text', ({ text, reason }) => {
    expect(urlFormViolation(text)).toBe(reason ?? undefined)
  })

  it('refuses them before the browser normalises the URL', () => {
    // A browser reads the host of this URL as api.example.com; java.net.URL as evil.test.
    expect(new URL('https://api.example.com\\@evil.test/').hostname).toBe('api.example.com')
    expect(networkViolation('https://api.example.com\\@evil.test/', ['api.example.com'])).toBe(
      'URL has a backslash before its path',
    )
  })
})

describe('request URLs, as a debug build of the shells refuses them', () => {
  it.each(cases.urls)('reads $url', ({ url, allow, debug }) => {
    expect(networkViolation(url, allow)).toBe(debug ?? undefined)
  })
})

describe('what the policy refuses, with the shells’ reasons', () => {
  const allow = ['api.example.com', '*.example.org']

  it('allows HTTPS to a listed host, and every HTTPS host without a list', () => {
    expect(networkViolation('https://api.example.com/v1?q=1', allow)).toBeUndefined()
    expect(networkViolation('https://a.example.org/', allow)).toBeUndefined()
    expect(networkViolation('https://API.EXAMPLE.COM./', allow)).toBeUndefined()
    expect(networkViolation('https://anything.test/', [])).toBeUndefined()
  })

  it('refuses a host the list does not name', () => {
    expect(networkViolation('https://example.org/', allow)).toBe(
      'host example.org is not in network.allow',
    )
    expect(networkViolation('https://Other.Test/', allow)).toBe(
      'host other.test is not in network.allow',
    )
  })

  it('refuses plain HTTP except to a loopback host, as a debug build does', () => {
    expect(networkViolation('http://api.example.com/', allow)).toBe('only https URLs are allowed')
    expect(networkViolation('ws://api.example.com/', allow)).toBe('only https URLs are allowed')
    expect(networkViolation('http://10.0.2.2:3000/', allow)).toBe('only https URLs are allowed')
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(networkViolation(`http://${host}:3000/x`, allow)).toBeUndefined()
    }
    expect(LOOPBACK_HOSTS).toEqual(['localhost', '127.0.0.1', '::1'])
    // HTTPS to a loopback host goes through the list.
    expect(networkViolation('https://localhost/', allow)).toBe(
      'host localhost is not in network.allow',
    )
  })

  it('refuses a URL without a host instead of resolving it against the page', () => {
    expect(networkViolation('/api/items', allow)).toBe('URL has no host')
    expect(networkViolation('items?x=1', [])).toBe('URL has no host')
    expect(networkViolation('data:text/plain,hi', [])).toBe('URL has no host')
    expect(networkViolation('file:///etc/hosts', [])).toBe('URL has no host')
  })

  it('throws for text that is not a URL', () => {
    expect(() => networkViolation('http://exa mple.com/', [])).toThrow()
  })

  it('words the body limit as the shells do', () => {
    for (const source of [
      native('watchos/Sources/WearRuntime.swift'),
      native('wearos/main/WearRuntime.kt'),
    ]) {
      expect(source).toContain(`"${NETWORK_POLICY_PREFIX}`)
    }
    expect(fetchLimitMessage(MAX_FETCH_BODY_BYTES)).toBe(
      'response body exceeds the 8 MB fetch limit',
    )
    expect(fetchLimitMessage(10)).toBe('response body exceeds the 10 bytes fetch limit')
    expect(native('wearos/main/WearPolicy.kt')).toContain(
      'val size = if (limit % (1024 * 1024) == 0) "${limit / (1024 * 1024)} MB" else "$limit bytes"',
    )
  })
})

describe('the app’s fetch in the preview', () => {
  const policy = { allow: ['api.example.com'], maxBodyBytes: 16 }

  it('refuses before sending, with the message a watch rejects with', async () => {
    const send = vi.fn()
    const fetch = createPolicyFetch(send, policy)
    await expect(fetch('https://evil.test/x')).rejects.toThrow(
      'blocked by network policy: host evil.test is not in network.allow',
    )
    await expect(fetch('http://api.example.com/')).rejects.toThrow(
      'blocked by network policy: only https URLs are allowed',
    )
    await expect(fetch(new Request('https://evil.test/r'))).rejects.toThrow(
      'host evil.test is not in network.allow',
    )
    await expect(fetch('http://exa mple.com/')).rejects.toThrow(/^invalid URL$/)
    expect(send).not.toHaveBeenCalled()
  })

  it('resolves with the response once its body is in, and the app reads it', async () => {
    const response = answer('{"ok":true}', { status: 200 })
    const send = vi.fn(() => Promise.resolve(response))
    const fetch = createPolicyFetch(send, policy)
    const init = { method: 'POST', body: 'x' }
    const got = (await fetch('https://api.example.com/items', init)) as Response
    expect(got).toBe(response)
    expect(send).toHaveBeenCalledWith('https://api.example.com/items', init)
    expect(await got.json()).toEqual({ ok: true })
  })

  it('refuses a response a redirect brought from a host the list does not name', async () => {
    const response = answer(
      'moved',
      { status: 200 },
      { url: 'https://evil.test/landing', redirected: true },
    )
    const fetch = createPolicyFetch(() => Promise.resolve(response), policy)
    await expect(fetch('https://api.example.com/go')).rejects.toThrow(
      'blocked by network policy: host evil.test is not in network.allow',
    )
    const allowed = answer(
      'ok',
      { status: 200 },
      { url: 'https://api.example.com/landing', redirected: true },
    )
    const fine = createPolicyFetch(() => Promise.resolve(allowed), policy)
    expect(await fine('https://api.example.com/go')).toBe(allowed)
  })

  it('refuses a body over the limit, announced or not', async () => {
    const announced = answer('x'.repeat(17), {
      status: 200,
      headers: { 'Content-Length': '17' },
    })
    await expect(
      createPolicyFetch(() => Promise.resolve(announced), policy)('https://api.example.com/'),
    ).rejects.toThrow(/^response body exceeds the 16 bytes fetch limit$/)
    const streamed = answer(chunked(3, 8), { status: 200 })
    await expect(
      createPolicyFetch(() => Promise.resolve(streamed), policy)('https://api.example.com/'),
    ).rejects.toThrow('response body exceeds the 16 bytes fetch limit')
    const within = answer(chunked(2, 8), { status: 200 })
    const got = (await createPolicyFetch(
      () => Promise.resolve(within),
      policy,
    )('https://api.example.com/')) as Response
    expect((await got.arrayBuffer()).byteLength).toBe(16)
  })

  it('passes the browser’s own failure through', async () => {
    const failure = new TypeError('Failed to fetch')
    const fetch = createPolicyFetch(() => Promise.reject(failure), policy)
    await expect(fetch('https://api.example.com/')).rejects.toBe(failure)
  })
})

describe('the policy the page is given', () => {
  it('takes a list of host names and a positive body limit, and nothing else', () => {
    expect(networkPolicyOf({ allow: ['a.test', 7, '*.b.test'] })).toEqual({
      allow: ['a.test', '*.b.test'],
    })
    expect(networkPolicyOf({ allow: [], maxBodyBytes: 1024.5 })).toEqual({
      allow: [],
      maxBodyBytes: 1024,
    })
    expect(networkPolicyOf({ allow: [], maxBodyBytes: -1 })).toEqual({ allow: [] })
    expect(networkPolicyOf({ allow: 'a.test' })).toBeUndefined()
    expect(networkPolicyOf(undefined)).toBeUndefined()
    expect(normalizePageOptions({ network: { allow: ['a.test'] } }).network).toEqual({
      allow: ['a.test'],
    })
    expect('network' in normalizePageOptions({})).toBe(false)
  })
})
