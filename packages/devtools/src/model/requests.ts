import type { RequestEntry } from './types'

/**
 * Where a `fetch` call stands: waiting for its answer, answered with a status
 * under 400, answered with a status of 400 or more, refused by the network
 * policy, or failed otherwise.
 */
export type RequestStatus = 'pending' | 'ok' | 'http-error' | 'refused' | 'failed'

export const requestStatus = (entry: RequestEntry): RequestStatus => {
  if (entry.pending) {
    return 'pending'
  }
  if (entry.refused !== undefined) {
    return 'refused'
  }
  if (entry.error !== undefined) {
    return 'failed'
  }
  return entry.status !== undefined && entry.status >= 400 ? 'http-error' : 'ok'
}

/** The short text of the status column: the HTTP status, `refused`, `failed` or `pending`. */
export function requestStatusText(entry: RequestEntry): string {
  const status = requestStatus(entry)
  if (status === 'ok' || status === 'http-error') {
    return entry.status === undefined ? 'done' : String(entry.status)
  }
  return status
}

/** Which calls the panel lists. */
export type RequestKind = 'all' | 'failed' | 'refused' | 'pending'

export interface RequestFilter {
  readonly kind?: RequestKind
  /** Case-insensitive text matched against the method, the URL, the status, the code and the messages. */
  readonly text?: string
}

/** The calls that pass the filter, newest first. `failed` includes refusals and statuses of 400 or more. */
export function filterRequests(
  entries: readonly RequestEntry[],
  filter: RequestFilter = {},
): RequestEntry[] {
  const kind = filter.kind ?? 'all'
  const needle = (filter.text ?? '').trim().toLowerCase()
  const kept = entries.filter(entry => {
    const status = requestStatus(entry)
    if (kind === 'pending' && status !== 'pending') {
      return false
    }
    if (kind === 'refused' && status !== 'refused') {
      return false
    }
    if (
      kind === 'failed' &&
      status !== 'refused' &&
      status !== 'failed' &&
      status !== 'http-error'
    ) {
      return false
    }
    if (needle === '') {
      return true
    }
    const haystack = [
      entry.method,
      entry.url,
      requestStatusText(entry),
      entry.code ?? '',
      entry.error ?? '',
    ].join(' ')
    return haystack.toLowerCase().includes(needle)
  })
  return kept.reverse()
}

/** The count of the panel's badge: calls that failed or were refused. */
export const requestFailureCount = (entries: readonly RequestEntry[]): number =>
  entries.filter(entry => {
    const status = requestStatus(entry)
    return status === 'refused' || status === 'failed'
  }).length

/** The host and path of a URL for the list, without the scheme and the query; the URL itself when it has no host. */
export function shortUrl(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@?#]*@)?([^/?#]*)([^?#]*)/i.exec(url)
  if (!match || match[1] === '') {
    return url
  }
  return `${match[1]}${match[2] === '' ? '/' : match[2]}`
}
