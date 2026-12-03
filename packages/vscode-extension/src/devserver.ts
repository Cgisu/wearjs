/**
 * Reads the output of `wear dev --port 0 --embed`. The two lines below are an
 * interface of the CLI (see DEV_URL_PREFIX and EMBED_URL_PREFIX in
 * packages/cli/src/commands/dev.ts); everything else the server prints is
 * build output and is ignored here.
 */
import type { DevTools } from './watchlogs'

export const DEV_URL_PREFIX = 'wear dev: '
export const EMBED_URL_PREFIX = 'embed: '
/**
 * `tools: <base url> <token>` (TOOLS_LINE_PREFIX in the CLI): the token of the
 * page's routes, for the Preview lens and the watch logs. A CLI that does not
 * print it still gives a preview; the two features stay off.
 */
export const TOOLS_LINE_PREFIX = 'tools: '

export interface DevUrls {
  url: string
  embedUrl: string
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g

/** Only a loopback http URL is accepted: the server listens on 127.0.0.1 only. */
const loopbackUrl = (text: string): string | undefined => {
  try {
    const url = new URL(text.trim())
    return url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

/** `<base url> <token>`: a loopback origin and a hex token; undefined for anything else. */
export const parseToolsLine = (text: string): DevTools | undefined => {
  const [base, token, ...rest] = text.trim().split(/\s+/)
  const url = base === undefined ? undefined : loopbackUrl(base)
  if (
    url === undefined ||
    token === undefined ||
    rest.length > 0 ||
    !/^[0-9a-f]{16,}$/.test(token)
  ) {
    return undefined
  }
  return { base: new URL(url).origin, token }
}

/**
 * Line-buffered parser: feed it chunks as they arrive, in any split. `feed`
 * returns the URLs once both lines have been seen, and `undefined` before.
 */
export class DevOutputParser {
  private pending = ''
  private url: string | undefined
  private embedUrl: string | undefined
  private done = false
  /** The base URL and token of the `tools:` line, once it was seen. */
  tools: DevTools | undefined

  feed(chunk: string): DevUrls | undefined {
    this.pending += chunk
    const lines = this.pending.split('\n')
    this.pending = lines.pop() ?? ''
    for (const raw of lines) {
      this.line(raw)
    }
    return this.result()
  }

  /** Process a final line that has no trailing newline (the stream ended). */
  end(): DevUrls | undefined {
    if (this.pending !== '') {
      this.line(this.pending)
      this.pending = ''
    }
    return this.result()
  }

  private line(raw: string): void {
    const line = raw.replace(ANSI, '').replace(/\r$/, '')
    if (line.startsWith(DEV_URL_PREFIX)) {
      this.url = loopbackUrl(line.slice(DEV_URL_PREFIX.length)) ?? this.url
    } else if (line.startsWith(EMBED_URL_PREFIX)) {
      this.embedUrl = loopbackUrl(line.slice(EMBED_URL_PREFIX.length)) ?? this.embedUrl
    } else if (line.startsWith(TOOLS_LINE_PREFIX)) {
      this.tools = parseToolsLine(line.slice(TOOLS_LINE_PREFIX.length)) ?? this.tools
    }
  }

  private result(): DevUrls | undefined {
    if (this.done || this.url === undefined || this.embedUrl === undefined) {
      return undefined
    }
    this.done = true
    return { url: this.url, embedUrl: this.embedUrl }
  }
}
