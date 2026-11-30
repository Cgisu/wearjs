import { spawn } from 'child_process'
import { randomBytes, timingSafeEqual } from 'crypto'
import * as http from 'http'
import type { AddressInfo } from 'net'
import * as path from 'path'
import { build, context, formatMessages } from 'esbuild'
import type { BuildContext, BuildResult, Message } from 'esbuild'
import { DEVICE_SIZES, PAGE_CSS, PREVIEW_CSS } from '@wearjs/preview'
import { bundleDefine, resolveAppEntry } from './sync'

export interface DevServerOptions {
  /** Port to listen on (default 5180); 0 picks a free one. */
  port?: number
  skin?: 'watchos' | 'wearos'
  /** A key of the preview's device sizes. */
  size?: string
  /** Open the page in the default browser. */
  open?: boolean
  /** Module that provides `createPreviewPage`; tests point it at the preview sources. */
  previewEntry?: string
  /** Terminal output (default `console.log`). */
  log?: (line: string) => void
}

export interface DevServer {
  url: string
  port: number
  close(): Promise<void>
}

export const DEFAULT_DEV_PORT = 5180

const MAX_LOG_BODY = 64 * 1024
const MAX_LOG_ENTRIES = 200
const MAX_LOG_TEXT = 2000
const HEARTBEAT_MS = 25_000
const ROUTE = {
  client: '/__wear/client.js',
  app: '/__wear/app.js',
  events: '/__wear/events',
  log: '/__wear/log',
}

interface BuildState {
  id: string
  code?: string
  error?: string
}

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

/** Terminal-safe single entry: control characters (escape sequences) are removed. */
const cleanLogText = (text: string): string => {
  let cleaned = ''
  for (const char of text.slice(0, MAX_LOG_TEXT).replace(/\r\n?|\n/g, '\n  ')) {
    const code = char.charCodeAt(0)
    if (char === '\n' || (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f))) {
      cleaned += char
    }
  }
  return cleaned
}

const tokenMatches = (expected: Buffer, given: string | null): boolean => {
  if (given === null) {
    return false
  }
  const actual = Buffer.from(given)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

const pageHtml = (config: unknown): string =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wear dev</title>
<style>${PREVIEW_CSS}</style>
<style>${PAGE_CSS}</style>
</head>
<body>
<div id="wear-root"></div>
<script type="application/json" id="wear-config">${escapeScriptJson(config)}</script>
<script src="${ROUTE.client}"></script>
<script src="${ROUTE.app}"></script>
</body>
</html>
`

const clientSource = (previewEntry: string): string => `
import { createPreviewPage } from ${JSON.stringify(previewEntry)}
const config = JSON.parse(document.getElementById('wear-config').textContent)
globalThis.__WEAR_PAGE__ = createPreviewPage(document.getElementById('wear-root'), config)
`

const buildErrorScript = (text: string): string =>
  `(globalThis.__WEAR_PAGE__ && globalThis.__WEAR_PAGE__.showBuildError(${JSON.stringify(text)}))\n`

const formatErrors = async (errors: Message[]): Promise<string> =>
  (await formatMessages(errors, { kind: 'error', color: false, terminalWidth: 100 })).join('\n')

const openUrl = (url: string): void => {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]]
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true })
    child.on('error', () => undefined)
    child.unref()
  } catch {
    // The URL is printed anyway.
  }
}

/**
 * Serve the app in the browser on the loopback interface: bundle it for the
 * browser, draw it with the preview renderer, rebuild on change and push
 * reloads and build errors to the page.
 *
 * The bundle runs in the browser's engine and is not lowered to ES5. The
 * limits of the watch engines are enforced by `wear sync`, not by this server.
 */
export async function startDevServer(
  projectDir: string,
  options: DevServerOptions = {},
): Promise<DevServer> {
  const out = options.log ?? ((line: string) => console.log(line))
  const entry = resolveAppEntry(projectDir)
  const skin = options.skin
  if (skin !== undefined && skin !== 'watchos' && skin !== 'wearos') {
    throw new Error(`Unknown skin "${String(skin)}". Use watchos or wearos.`)
  }
  if (
    options.size !== undefined &&
    !Object.prototype.hasOwnProperty.call(DEVICE_SIZES, options.size)
  ) {
    throw new Error(
      `Unknown size "${options.size}". Use one of: ${Object.keys(DEVICE_SIZES).join(', ')}.`,
    )
  }
  const requestedPort = options.port ?? DEFAULT_DEV_PORT
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid port "${String(options.port)}". Use --port <0-65535>.`)
  }

  const token = randomBytes(24).toString('hex')
  const tokenBuffer = Buffer.from(token)
  const clients = new Set<http.ServerResponse>()
  let buildCount = 0
  let state: BuildState = { id: '0' }
  let lastGoodCode: string | undefined
  let closed = false

  const send = (message: unknown): void => {
    const frame = `data: ${JSON.stringify(message)}\n\n`
    for (const client of clients) {
      client.write(frame)
    }
  }

  // esbuild reports every (re)build here; the first one resolves `firstBuild`.
  let startedAt = Date.now()
  let resolveFirst: () => void = () => undefined
  const firstBuild = new Promise<void>(resolve => {
    resolveFirst = resolve
  })
  let first = true
  const onBuilt = async (result: BuildResult): Promise<void> => {
    const id = String(++buildCount)
    if (result.errors.length > 0 || !result.outputFiles || result.outputFiles.length === 0) {
      const error = await formatErrors(result.errors)
      state = { id: state.id, code: lastGoodCode, error: error || 'Build failed' }
      out(`build failed:\n${state.error}`)
      send({ type: 'build-error', text: state.error })
    } else {
      const code = result.outputFiles[0].text
      lastGoodCode = code
      state = { id, code }
      out(
        `rebuilt in ${Date.now() - startedAt} ms (${(Buffer.byteLength(code) / 1024).toFixed(1)} kB)`,
      )
      send({ type: 'build-ok', id })
      if (!first) {
        send({ type: 'reload', id })
      }
    }
    first = false
    resolveFirst()
  }

  let ctx: BuildContext | undefined
  let server: http.Server | undefined
  const cleanup = async (): Promise<void> => {
    for (const client of clients) {
      client.end()
    }
    clients.clear()
    await ctx?.dispose()
    ctx = undefined
  }

  try {
    ctx = await context({
      entryPoints: [entry],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      sourcemap: 'inline',
      write: false,
      define: bundleDefine(true),
      absWorkingDir: projectDir,
      logLevel: 'silent',
      plugins: [
        {
          name: 'wear-dev-events',
          setup(b) {
            b.onStart(() => {
              startedAt = Date.now()
            })
            b.onEnd(result => onBuilt(result))
          },
        },
      ],
    })
    await ctx.watch()
    await firstBuild

    const previewEntry = options.previewEntry ?? '@wearjs/preview'
    const clientBuild = await build({
      stdin: {
        contents: clientSource(previewEntry),
        // Resolve the preview package from the CLI's own location, not the project's.
        resolveDir: path.resolve(__dirname, '..', '..'),
        sourcefile: 'wear-dev-client.js',
        loader: 'js',
      },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
    })
    const clientCode = clientBuild.outputFiles[0].text

    let allowedHosts = new Set<string>()
    const securityHeaders = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    const reply = (
      res: http.ServerResponse,
      status: number,
      type: string | undefined,
      body: string,
      extra: Record<string, string> = {},
    ): void => {
      res.writeHead(status, {
        ...securityHeaders,
        ...(type ? { 'Content-Type': type } : {}),
        ...extra,
      })
      res.end(body)
    }
    const deny = (res: http.ServerResponse, status: number, text: string): void =>
      reply(res, status, 'text/plain; charset=utf-8', `${text}\n`)

    const handleLog = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      const declared = Number(req.headers['content-length'] ?? 0)
      if (declared > MAX_LOG_BODY) {
        res.setHeader('Connection', 'close')
        deny(res, 413, 'Payload too large')
        req.resume()
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      let rejected = false
      req.on('data', (chunk: Buffer) => {
        if (rejected) {
          return
        }
        size += chunk.length
        if (size > MAX_LOG_BODY) {
          rejected = true
          chunks.length = 0
          res.setHeader('Connection', 'close')
          deny(res, 413, 'Payload too large')
          return
        }
        chunks.push(chunk)
      })
      req.on('error', () => undefined)
      req.on('end', () => {
        if (rejected) {
          return
        }
        let parsed: unknown
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          deny(res, 400, 'Malformed JSON')
          return
        }
        if (!Array.isArray(parsed)) {
          deny(res, 400, 'Expected a JSON array')
          return
        }
        for (const item of parsed.slice(0, MAX_LOG_ENTRIES)) {
          if (typeof item !== 'object' || item === null) {
            continue
          }
          const { kind, text } = item as { kind?: unknown; text?: unknown }
          if (typeof text !== 'string') {
            continue
          }
          out(`${kind === 'error' ? '[app:error]' : '[app]'} ${cleanLogText(text)}`)
        }
        res.writeHead(204, securityHeaders)
        res.end()
      })
    }

    const handleEvents = (res: http.ServerResponse): void => {
      res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
      })
      res.write(': connected\n\n')
      res.write(
        `data: ${JSON.stringify(
          state.error
            ? { type: 'build-error', text: state.error }
            : { type: 'build-ok', id: state.id },
        )}\n\n`,
      )
      clients.add(res)
      res.on('close', () => clients.delete(res))
    }

    server = http.createServer((req, res) => {
      const host = req.headers.host
      if (host === undefined || !allowedHosts.has(host)) {
        deny(res, 403, 'Forbidden host')
        return
      }
      // Browsers label where a request comes from. Another site, or another
      // local server's page, must not load the bundle or the page as a
      // subresource; a direct navigation carries "none".
      const fetchSite = req.headers['sec-fetch-site']
      if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        deny(res, 403, 'Forbidden: cross-site request')
        return
      }
      if (req.method !== 'GET' && req.method !== 'POST') {
        deny(res, 405, 'Method not allowed')
        return
      }
      let url: URL
      try {
        url = new URL(req.url ?? '/', `http://${host}`)
      } catch {
        deny(res, 400, 'Bad request')
        return
      }
      const route = url.pathname
      const guarded = route === ROUTE.events || route === ROUTE.log
      if (guarded && !tokenMatches(tokenBuffer, url.searchParams.get('token'))) {
        deny(res, 403, 'Forbidden')
        return
      }
      if (req.method === 'POST') {
        if (route !== ROUTE.log) {
          deny(res, 404, 'Not found')
          return
        }
        if (
          !req.headers.origin ||
          !allowedHosts.has(req.headers.origin.replace(/^http:\/\//, ''))
        ) {
          deny(res, 403, 'Forbidden origin')
          return
        }
        handleLog(req, res)
        return
      }
      switch (route) {
        case '/':
          reply(
            res,
            200,
            'text/html; charset=utf-8',
            pageHtml({
              skin,
              size: options.size,
              session: {
                eventsUrl: `${ROUTE.events}?token=${token}`,
                logUrl: `${ROUTE.log}?token=${token}`,
                buildId: state.id,
              },
            }),
            { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" },
          )
          return
        case ROUTE.client:
          reply(res, 200, 'text/javascript; charset=utf-8', clientCode)
          return
        case ROUTE.app:
          // After a failed rebuild the last good bundle still runs; the leading
          // script reports the error to the page.
          reply(
            res,
            200,
            'text/javascript; charset=utf-8',
            (state.error ? buildErrorScript(state.error) : '') + (state.code ?? ''),
          )
          return
        case ROUTE.events:
          handleEvents(res)
          return
        default:
          deny(res, 404, 'Not found')
      }
    })

    const httpServer = server
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', (error: NodeJS.ErrnoException) => {
        reject(
          error.code === 'EADDRINUSE'
            ? new Error(`Port ${requestedPort} is already in use. Choose another with --port <n>.`)
            : error,
        )
      })
      httpServer.listen(requestedPort, '127.0.0.1', () => resolve())
    })
    const port = (httpServer.address() as AddressInfo).port
    allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`])

    const heartbeat = setInterval(() => {
      for (const client of clients) {
        client.write(': keep-alive\n\n')
      }
    }, HEARTBEAT_MS)
    heartbeat.unref()

    const url = `http://127.0.0.1:${port}/`
    out(`wear dev: ${url}`)
    if (options.open) {
      openUrl(url)
    }

    return {
      url,
      port,
      async close() {
        if (closed) {
          return
        }
        closed = true
        clearInterval(heartbeat)
        await cleanup()
        await new Promise<void>(resolve => {
          httpServer.close(() => resolve())
          httpServer.closeAllConnections()
        })
      },
    }
  } catch (error) {
    await cleanup()
    server?.close()
    throw error
  }
}
