/**
 * Links: URLs of the app's own schemes (wear.config.json `links.schemes`)
 * that open the app at a screen, `<scheme>://open/<route>?<key>=<value>…`.
 * The shells read such a URL into an open request with the source `url`;
 * the script checks it as every request.
 */

/** The host of every link. */
export const LINK_HOST = 'open'

/**
 * A scheme of `links.schemes`: a letter first (RFC 3986, section 3.1), then
 * letters, digits, `+`, `-` and `.`, all lower case, since Android matches
 * schemes case-sensitively. Not `http` or `https`, which are web links, and
 * not a scheme that starts with `wearjs`, which the shells keep for their
 * own URIs (`wearjs-notification`).
 */
export const LINK_SCHEME_PATTERN = '^(?!https?$)(?!wearjs)[a-z][a-z0-9+.-]*$'

/** Why `entry` cannot be a scheme of `links.schemes`; undefined when it can. */
export function linkSchemeProblem(entry: unknown): string | undefined {
  if (typeof entry !== 'string') return 'must be a string'
  if (entry === 'http' || entry === 'https') {
    return 'is a web scheme; links take a custom scheme of the app, such as "myapp"'
  }
  if (entry.startsWith('wearjs')) {
    return 'starts with "wearjs", which the shells keep for their own URIs'
  }
  if (!new RegExp(LINK_SCHEME_PATTERN).test(entry)) {
    return 'must start with a lowercase letter and hold only lowercase letters, digits, "+", "-" and "."'
  }
  return undefined
}

/** The schemes of `links.schemes`, each once, in the order written; empty when links are off. */
export const linkSchemes = (config: { links?: { schemes?: string[] } }): string[] =>
  Array.from(new Set(config.links?.schemes ?? []))
