// The network policy of the shells, applied to the app's `fetch` in the
// browser preview, with the shells' messages. No DOM access: it runs in Node
// and in tests with any `fetch`.

/** The start of the message a refused `fetch` rejects with; the reason follows it. */
export const NETWORK_POLICY_PREFIX = 'blocked by network policy: '

/** The largest response body the shells read (8 MB). */
export const MAX_FETCH_BODY_BYTES = 8 * 1024 * 1024

/**
 * The hosts a debug build reaches over plain HTTP. The shells allow these,
 * and the Wear OS emulator's name for the development machine, which a
 * browser does not have.
 */
export const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1']

/** What the preview applies to the app's `fetch`. */
export interface NetworkPolicy {
  /** `network.allow` of `wear.config.json`, normalized; an empty list allows every host. */
  allow: readonly string[]
  /** The largest response body in bytes. Default {@link MAX_FETCH_BODY_BYTES}. */
  maxBodyBytes?: number
}

/**
 * The matching rule of `network.allow`, as the shells implement it: an empty
 * list allows every host; otherwise a host equals an entry, or ends with
 * `.<suffix>` for a `*.<suffix>` entry (the bare suffix does not match). Case,
 * IPv6 brackets and a trailing dot are ignored.
 */
export function hostAllowed(host: string, allow: readonly string[]): boolean {
  if (allow.length === 0) {
    return true
  }
  const name = hostName(host)
  return allow.some(entry =>
    entry.startsWith('*.')
      ? name.endsWith(entry.slice(1)) && name.length > entry.length - 1
      : name === entry,
  )
}

const hostName = (host: string): string =>
  host.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '')

/**
 * Why the text of a URL, or of a redirect's Location, has a form the shells
 * refuse, or `undefined`: a backslash before its path, or a user name or
 * password. The shells read the text itself, before any parser, because
 * parsers disagree on where such an authority ends: a browser reads the host
 * of `https://a.test\@b.test/` as `a.test`, java.net.URL as `b.test`. The
 * scheme, when there is one, is followed by the run of slashes and
 * backslashes that opens an authority (two or more), and the authority runs
 * to the next `/`, `?` or `#`. Spaces and control characters around the text
 * are ignored.
 */
export function urlFormViolation(text: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const trimmed = text.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.exec(trimmed)
  const rest = scheme ? trimmed.slice(scheme[0].length) : trimmed
  const lead = /^[/\\]*/.exec(rest)?.[0] ?? ''
  if (lead.includes('\\')) {
    return 'URL has a backslash before its path'
  }
  if (lead.length < 2) {
    return undefined
  }
  const authority = /^[^/?#]*/.exec(rest.slice(lead.length))?.[0] ?? ''
  if (authority.includes('\\')) {
    return 'URL has a backslash before its path'
  }
  if (authority.includes('@')) {
    return 'URL has a user name or password'
  }
  return undefined
}

/**
 * Why the shells' policy refuses `url` in a debug build, or `undefined` when
 * it allows it: the form of its text ({@link urlFormViolation}), then HTTPS
 * only, plain HTTP to a loopback host as well, and a host that `allow` lists.
 * A URL without a host (a relative one, `data:`) is refused, as on a watch;
 * the page's own address is not used to resolve it. Throws a `TypeError` for
 * text that is not a URL at all.
 */
export function networkViolation(url: string, allow: readonly string[]): string | undefined {
  const form = urlFormViolation(url)
  if (form !== undefined) {
    return form
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // A relative URL parses against a base; text that is not a URL does not.
    new URL(url, 'https://relative.invalid/')
    return 'URL has no host'
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase()
  const host = hostName(parsed.hostname)
  if (host === '') {
    return 'URL has no host'
  }
  if (scheme !== 'https') {
    if (scheme === 'http' && LOOPBACK_HOSTS.includes(host)) {
      return undefined
    }
    return 'only https URLs are allowed'
  }
  return hostAllowed(host, allow) ? undefined : `host ${host} is not in network.allow`
}

/** The message of a response body larger than `limit` bytes, as the shells word it. */
export function fetchLimitMessage(limit: number): string {
  const megabyte = 1024 * 1024
  const size = limit % megabyte === 0 ? `${limit / megabyte} MB` : `${limit} bytes`
  return `response body exceeds the ${size} fetch limit`
}

/** The parts of a `fetch` response the policy reads; a browser's `Response` has them. */
interface PolicyResponse {
  readonly url?: string
  readonly redirected?: boolean
  readonly headers?: { get(name: string): string | null }
  readonly body?: { cancel(reason?: unknown): Promise<void> } | null
  clone(): {
    readonly body?: {
      getReader(): {
        read(): Promise<{ done: boolean; value?: { byteLength: number } }>
        cancel(reason?: unknown): Promise<void>
      }
    } | null
    arrayBuffer(): Promise<{ byteLength: number }>
  }
}

/** A `fetch` as the policy calls it. */
type FetchFunction = (input: unknown, init?: unknown) => Promise<unknown>

const urlOf = (input: unknown): string =>
  typeof input === 'string'
    ? input
    : typeof input === 'object' &&
        input !== null &&
        typeof (input as { url?: unknown }).url === 'string'
      ? (input as { url: string }).url
      : String(input)

/** Whether the body of a copy of `response` stays within `limit` bytes; reading stops once it does not. */
async function bodyWithin(response: PolicyResponse, limit: number): Promise<boolean> {
  const declared = Number(response.headers?.get('content-length') ?? NaN)
  if (Number.isFinite(declared) && declared > limit) {
    return false
  }
  const copy = response.clone()
  const reader = copy.body?.getReader()
  if (!reader) {
    return (await copy.arrayBuffer()).byteLength <= limit
  }
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      return true
    }
    size += value?.byteLength ?? 0
    if (size > limit) {
      await reader.cancel().catch(() => undefined)
      return false
    }
  }
}

/**
 * A `fetch` that applies the shells' policy around `send`: a URL the policy
 * refuses rejects with `blocked by network policy: <reason>` before anything
 * is sent; a response that a redirect brought from a URL the policy refuses
 * rejects with the same message; a body over the limit rejects with
 * `response body exceeds the 8 MB fetch limit`. Otherwise the call resolves
 * with the response `send` gave, once its body has arrived, as a shell
 * resolves a `fetch` once it has read the body.
 *
 * A browser follows redirects by itself and does not show them to a page, so
 * only the URL a redirect ended at is checked, after the browser normalised
 * it: not each hop, not the count of five, and not the text of a Location
 * header. The credential headers a shell stops sending once a redirect leaves
 * the origin are the browser's: the Fetch standard removes `Authorization`
 * at a redirect to another origin, and a page cannot set `Cookie` or a
 * `Proxy-` header at all (forbidden request headers).
 */
export function createPolicyFetch<F extends (...args: never[]) => Promise<unknown>>(
  send: F,
  policy: NetworkPolicy,
): F {
  const call = send as unknown as FetchFunction
  const limit = policy.maxBodyBytes ?? MAX_FETCH_BODY_BYTES
  const refuse = (reason: string): Promise<never> =>
    Promise.reject(new Error(`${NETWORK_POLICY_PREFIX}${reason}`))
  const policed: FetchFunction = async (input, init) => {
    let reason: string | undefined
    try {
      reason = networkViolation(urlOf(input), policy.allow)
    } catch {
      throw new Error('invalid URL')
    }
    if (reason !== undefined) {
      return refuse(reason)
    }
    const response = (await call(input, init)) as PolicyResponse
    if (typeof response !== 'object' || response === null) {
      return response
    }
    if (response.redirected === true && typeof response.url === 'string' && response.url !== '') {
      const after = networkViolation(response.url, policy.allow)
      if (after !== undefined) {
        await response.body?.cancel().catch(() => undefined)
        return refuse(after)
      }
    }
    if (typeof response.clone === 'function' && !(await bodyWithin(response, limit))) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(fetchLimitMessage(limit))
    }
    return response
  }
  return policed as unknown as F
}
