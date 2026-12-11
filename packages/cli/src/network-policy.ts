/**
 * Network allow-list entries from `wear.config.json` (`network.allow`): a host
 * name (`api.example.com`) or a wildcard for subdomains (`*.example.com`).
 * No scheme, path, port or userinfo. The native shells enforce the list; this
 * module validates and normalizes entries and states the matching rule they
 * implement.
 */

const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
const HOST_PATTERN = new RegExp(`^(\\*\\.)?${LABEL}(\\.${LABEL})*$`)

/** Returns an explanation when the entry is not a valid host or wildcard, else undefined. */
export function allowEntryProblem(entry: unknown): string | undefined {
  if (typeof entry !== 'string' || entry.trim() === '') {
    return 'must be a non-empty string'
  }
  if (entry.includes('://')) return 'must not include a scheme'
  if (/[/?#]/.test(entry)) return 'must not include a path, query or fragment'
  if (entry.includes('@')) return 'must not include credentials'
  if (/:\d*$/.test(entry) || entry.includes(':')) return 'must not include a port'
  if (!HOST_PATTERN.test(entry.trim().toLowerCase())) {
    return 'must be a host name such as "api.example.com" or "*.example.com"'
  }
  return undefined
}

/** Lower-cases, trims and de-duplicates entries; throws on an invalid one. */
export function normalizeAllowList(entries: readonly string[] | undefined): string[] {
  const result: string[] = []
  for (const entry of entries ?? []) {
    const problem = allowEntryProblem(entry)
    if (problem !== undefined) {
      throw new Error(`invalid network.allow entry "${String(entry)}": ${problem}`)
    }
    const normalized = entry.trim().toLowerCase()
    if (!result.includes(normalized)) result.push(normalized)
  }
  return result
}

/**
 * The rule the native handlers implement. An empty list allows every host;
 * otherwise a host must equal an entry, or end with ".<suffix>" for a
 * "*.<suffix>" entry (the bare suffix itself does not match). Case, IPv6
 * brackets and a trailing dot are ignored.
 */
export function hostAllowed(host: string, allow: readonly string[]): boolean {
  if (allow.length === 0) return true
  const h = host.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '')
  return allow.some(entry =>
    entry.startsWith('*.')
      ? h.endsWith(entry.slice(1)) && h.length > entry.length - 1
      : h === entry,
  )
}
