import type { ChildProcess, SpawnOptions } from 'child_process'
import { EventEmitter } from 'events'
import * as fs from 'fs'
import * as http from 'http'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { initProject } from './commands/init'
import { parsePageCommand, startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import { devtoolsMismatchMessage } from './commands/dev-sessions'

const PREVIEW_ENTRY = stagePreviewEntry()
const WAIT = 15000
const DEVTOOLS_JS =
  'globalThis.WearDevtools = { mountDevtools() {}, createPageHookAdapter() { return {} } }\n'
const DEVTOOLS_CSS = '.wear-devtools { color: red }\n'
const MISSING_DEVTOOLS = path.join(os.tmpdir(), 'wear-dev-no-devtools')

const devtoolsFixture = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-tools-'))
  fs.writeFileSync(path.join(dir, 'devtools.js'), DEVTOOLS_JS)
  fs.writeFileSync(path.join(dir, 'devtools.css'), DEVTOOLS_CSS)
  return dir
}

interface Response {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

const request = (
  server: DevServer,
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: server.port,
        path: pathname,
        method: init.method ?? 'GET',
        headers: init.headers,
        agent: false,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })

/** A server-sent event stream with an awaitable message list. */
const openEvents = (server: DevServer, token: string) => {
  const messages: { type: string; [key: string]: unknown }[] = []
  const waiters: (() => void)[] = []
  let buffer = ''
  let response: http.IncomingMessage | undefined
  const req = http.request(
    {
      host: '127.0.0.1',
      port: server.port,
      path: `/__wear/events?token=${token}`,
      agent: false,
    },
    res => {
      response = res
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        buffer += chunk
        let at: number
        while ((at = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, at)
          buffer = buffer.slice(at + 2)
          if (frame.startsWith('data: ')) {
            messages.push(JSON.parse(frame.slice(6)))
            waiters.splice(0).forEach(wake => wake())
          }
        }
      })
    },
  )
  req.on('error', () => undefined)
  req.end()
  const waitFor = (type: string, from = 0): Promise<{ type: string; [key: string]: unknown }> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${type}" event`)), WAIT)
      const check = (): void => {
        const found = messages.slice(from).find(message => message.type === type)
        if (found) {
          clearTimeout(timer)
          resolve(found)
        } else {
          waiters.push(check)
        }
      }
      check()
    })
  return {
    messages,
    waitFor,
    close: () => {
      req.destroy()
      response?.destroy()
    },
  }
}

const tokenOf = (html: string): string => {
  const match = /events\?token=([0-9a-f]+)/.exec(html)
  if (!match) {
    throw new Error('token missing from page')
  }
  return match[1]
}

describe('wear dev', () => {
  let dir: string
  let server: DevServer
  let lines: string[]
  let token: string
  let toolsDir: string
  const appFile = (): string => path.join(dir, 'app/app.js')

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    fs.writeFileSync(appFile(), "globalThis.flag = 'one:' + __WEAR_DEV__\n")
    toolsDir = devtoolsFixture()
    lines = []
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: toolsDir,
      log: line => lines.push(line),
    })
    token = tokenOf((await request(server, '/')).body)
  }, WAIT)

  afterEach(async () => {
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(toolsDir, { recursive: true, force: true })
  })

  it('serves the page with the token, both scripts and the security headers', async () => {
    const page = await request(server, '/')
    expect(page.status).toBe(200)
    expect(page.headers['content-type']).toContain('text/html')
    expect(page.headers['cache-control']).toBe('no-store')
    expect(page.headers['x-content-type-options']).toBe('nosniff')
    expect(page.headers['access-control-allow-origin']).toBeUndefined()
    expect(page.body).toContain('/__wear/client.js')
    expect(page.body).toContain('/__wear/app.js')
    expect(page.body).toContain(`/__wear/log?token=${token}`)
    expect(lines[0]).toMatch(/rebuilt in \d+ ms/)
    expect(lines.some(line => line.includes(server.url))).toBe(true)
  })

  it('gives the page network.allow of wear.config.json, read again at each load', async () => {
    const configOf = (html: string): { network?: { allow: string[] } } => {
      const match = /<script type="application\/json" id="wear-config">(.*?)<\/script>/.exec(html)
      return JSON.parse(match?.[1] ?? 'null')
    }
    expect(configOf((await request(server, '/')).body).network).toEqual({ allow: [] })
    const file = path.join(dir, 'wear.config.json')
    const config = JSON.parse(fs.readFileSync(file, 'utf8'))
    fs.writeFileSync(
      file,
      JSON.stringify({ ...config, network: { allow: [' API.example.com', '*.example.org'] } }),
    )
    expect(configOf((await request(server, '/')).body).network).toEqual({
      allow: ['api.example.com', '*.example.org'],
    })
    fs.writeFileSync(file, JSON.stringify({ ...config, network: { allow: ['https://x.test'] } }))
    expect(configOf((await request(server, '/')).body).network).toEqual({ allow: [] })
    // The relay routes of the inspector and the browser extension use the page's own fetch.
    const client = await request(server, '/__wear/client.js')
    expect(client.body).toContain('fetch: page.fetch')
  })

  it('serves the inspector assets and wires them into the page and the client', async () => {
    const page = await request(server, '/')
    expect(page.body).toContain('<link rel="stylesheet" href="/__wear/devtools.css">')
    const html = page.body
    expect(html.indexOf('/__wear/devtools.js')).toBeGreaterThan(-1)
    expect(html.indexOf('/__wear/devtools.js')).toBeLessThan(html.indexOf('/__wear/client.js'))
    expect(page.headers['content-security-policy']).toBe("frame-ancestors 'none'")
    expect(lines.some(line => line.includes('inspector unavailable'))).toBe(false)

    const script = await request(server, '/__wear/devtools.js')
    expect(script.status).toBe(200)
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8')
    expect(script.headers['cache-control']).toBe('no-store')
    expect(script.headers['x-content-type-options']).toBe('nosniff')
    expect(script.body).toBe(DEVTOOLS_JS)
    const style = await request(server, '/__wear/devtools.css')
    expect(style.status).toBe(200)
    expect(style.headers['content-type']).toBe('text/css; charset=utf-8')
    expect(style.body).toBe(DEVTOOLS_CSS)

    const client = await request(server, '/__wear/client.js')
    expect(client.body).toContain('mountDevtools')
    expect(client.body).toContain('createPageHookAdapter')
    expect(client.body).toContain('onPreviewSelect')
    expect(client.body).toContain('"none"')
    // The page's second stream only watches the sessions; page commands go to its first one.
    expect(client.body).toContain('&client=observer')
  })

  it('serves JavaScript for the client and the app, with a source map and the dev flag', async () => {
    const client = await request(server, '/__wear/client.js')
    expect(client.status).toBe(200)
    expect(client.headers['content-type']).toContain('text/javascript')
    expect(client.body).toContain('createPreviewPage')
    const app = await request(server, '/__wear/app.js')
    expect(app.headers['content-type']).toContain('text/javascript')
    expect(app.body).toContain('sourceMappingURL=data:application/json;base64,')
    expect(app.body).toContain('one:')
    expect(app.body).toContain('true')
    expect(app.body).not.toContain('__WEAR_DEV__ ')
  })

  it(
    'reloads on a file change and serves the new bundle',
    async () => {
      const events = openEvents(server, token)
      await events.waitFor('build-ok')
      const from = events.messages.length
      fs.writeFileSync(appFile(), "globalThis.flag = 'two'\n")
      await events.waitFor('reload', from)
      const app = await request(server, '/__wear/app.js')
      expect(app.body).toContain('"two"')
      events.close()
    },
    WAIT * 2,
  )

  it(
    'keeps the last good bundle on a syntax error and recovers when it is fixed',
    async () => {
      const events = openEvents(server, token)
      await events.waitFor('build-ok')
      let from = events.messages.length
      fs.writeFileSync(appFile(), 'globalThis.flag = = broken\n')
      const failure = await events.waitFor('build-error', from)
      expect(String(failure.text)).toContain('app.js')
      const during = await request(server, '/__wear/app.js')
      expect(during.body).toContain('one:')
      expect(during.body).toContain('showBuildError')
      expect(lines.some(line => line.startsWith('build failed'))).toBe(true)

      from = events.messages.length
      fs.writeFileSync(appFile(), "globalThis.flag = 'fixed'\n")
      await events.waitFor('build-ok', from)
      await events.waitFor('reload', from)
      const after = await request(server, '/__wear/app.js')
      expect(after.body).toContain('"fixed"')
      expect(after.body).not.toContain('showBuildError')
      events.close()
    },
    WAIT * 2,
  )

  it('rejects a request whose Host header is not loopback', async () => {
    for (const target of [
      '/',
      '/__wear/app.js',
      '/__wear/devtools.js',
      '/__wear/devtools.css',
      `/__wear/events?token=${token}`,
    ]) {
      const res = await request(server, target, { headers: { Host: 'evil.example' } })
      expect(res.status).toBe(403)
    }
    const withPort = await request(server, '/', { headers: { Host: `localhost:${server.port}` } })
    expect(withPort.status).toBe(200)
    const wrongPort = await request(server, '/', { headers: { Host: 'localhost:1' } })
    expect(wrongPort.status).toBe(403)
  })

  it('rejects requests a browser marks as coming from another site', async () => {
    for (const site of ['cross-site', 'same-site']) {
      for (const target of [
        '/',
        '/__wear/app.js',
        '/__wear/client.js',
        '/__wear/devtools.js',
        '/__wear/devtools.css',
      ]) {
        const res = await request(server, target, { headers: { 'Sec-Fetch-Site': site } })
        expect(res.status).toBe(403)
      }
    }
    for (const site of ['same-origin', 'none']) {
      for (const target of ['/__wear/app.js', '/__wear/devtools.js', '/__wear/devtools.css']) {
        const res = await request(server, target, { headers: { 'Sec-Fetch-Site': site } })
        expect(res.status).toBe(200)
      }
    }
  })

  it('requires the token on the events and log routes', async () => {
    const origin = `http://127.0.0.1:${server.port}`
    for (const query of ['', '?token=wrong', '?token=']) {
      expect((await request(server, `/__wear/events${query}`)).status).toBe(403)
      const post = await request(server, `/__wear/log${query}`, {
        method: 'POST',
        headers: { Origin: origin },
        body: '[]',
      })
      expect(post.status).toBe(403)
    }
  })

  it('requires an Origin that matches the server on POST', async () => {
    const url = `/__wear/log?token=${token}`
    const body = JSON.stringify([{ kind: 'log', text: 'x' }])
    expect((await request(server, url, { method: 'POST', body })).status).toBe(403)
    expect(
      (
        await request(server, url, {
          method: 'POST',
          body,
          headers: { Origin: 'http://evil.example' },
        })
      ).status,
    ).toBe(403)
    expect(lines.some(line => line.includes('[app]'))).toBe(false)
  })

  it('rejects malformed and oversized log bodies', async () => {
    const url = `/__wear/log?token=${token}`
    const headers = { Origin: `http://127.0.0.1:${server.port}` }
    const bad = await request(server, url, { method: 'POST', headers, body: '{nope' })
    expect(bad.status).toBe(400)
    const notArray = await request(server, url, { method: 'POST', headers, body: '{}' })
    expect(notArray.status).toBe(400)
    const big = await request(server, url, {
      method: 'POST',
      headers,
      body: JSON.stringify([{ kind: 'log', text: 'x'.repeat(70 * 1024) }]),
    })
    expect(big.status).toBe(413)
  })

  it('prints forwarded logs to the terminal without control characters', async () => {
    const res = await request(server, `/__wear/log?token=${token}`, {
      method: 'POST',
      headers: { Origin: `http://localhost:${server.port}` },
      body: JSON.stringify([
        { kind: 'log', text: 'hello' },
        { kind: 'error', text: 'boom\u001b[31m' },
        { kind: 'log', text: 42 },
      ]),
    })
    expect(res.status).toBe(204)
    expect(lines).toContain('[app] hello')
    expect(lines).toContain('[app:error] boom[31m')
    expect(lines.filter(line => line.startsWith('[app'))).toHaveLength(2)
  })

  it('answers 404 for unknown paths and 405 for other methods', async () => {
    expect((await request(server, '/nope')).status).toBe(404)
    expect((await request(server, '/__wear/other')).status).toBe(404)
    expect((await request(server, '/', { method: 'PUT' })).status).toBe(405)
    expect((await request(server, '/', { method: 'DELETE' })).status).toBe(405)
  })
})

describe('wear dev lifecycle', () => {
  const project = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-life-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'globalThis.flag = 1\n')
    return dir
  }

  it('listens on the IPv4 loopback address only', async () => {
    const dir = project()
    const listen = vi.spyOn(http.Server.prototype, 'listen')
    try {
      const server = await startDevServer(dir, {
        port: 0,
        previewEntry: PREVIEW_ENTRY,
        devtoolsDir: MISSING_DEVTOOLS,
        log: () => undefined,
      })
      // The one listener is the dev server's, bound where it was asked to be.
      expect(listen).toHaveBeenCalledTimes(1)
      expect(listen.mock.calls[0][1]).toBe('127.0.0.1')
      const bound = (listen.mock.contexts[0] as http.Server).address() as net.AddressInfo
      expect(bound).toMatchObject({ address: '127.0.0.1', family: 'IPv4', port: server.port })
      expect(server.url).toBe(`http://127.0.0.1:${server.port}/`)
      await server.close()
    } finally {
      listen.mockRestore()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('frees the port on close, ending open event streams', async () => {
    const dir = project()
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: MISSING_DEVTOOLS,
      log: () => undefined,
    })
    const token = tokenOf((await request(server, '/')).body)
    const events = openEvents(server, token)
    await events.waitFor('build-ok')
    await server.close()
    await server.close()
    const free = await new Promise<boolean>(resolve => {
      const probe = net.createServer()
      probe.once('error', () => resolve(false))
      probe.listen(server.port, '127.0.0.1', () => probe.close(() => resolve(true)))
    })
    expect(free).toBe(true)
    events.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('fails with a message that names --port when the port is taken', async () => {
    const dir = project()
    const first = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: MISSING_DEVTOOLS,
      log: () => undefined,
    })
    await expect(
      startDevServer(dir, {
        port: first.port,
        previewEntry: PREVIEW_ENTRY,
        devtoolsDir: MISSING_DEVTOOLS,
        log: () => undefined,
      }),
    ).rejects.toThrow(/--port/)
    await first.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('serves the build error when the first build fails', async () => {
    const dir = project()
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'globalThis.flag = = nope\n')
    const lines: string[] = []
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: MISSING_DEVTOOLS,
      log: line => lines.push(line),
    })
    const app = await request(server, '/__wear/app.js')
    expect(app.body).toContain('showBuildError')
    expect(lines.some(line => line.startsWith('build failed'))).toBe(true)
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('falls back to the console panel and says so when the inspector files are missing', async () => {
    const dir = project()
    const lines: string[] = []
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: MISSING_DEVTOOLS,
      log: line => lines.push(line),
    })
    const notices = lines.filter(line => line.includes('inspector unavailable'))
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('devtools.js')
    expect(notices[0]).toContain('console panel')
    const page = await request(server, '/')
    expect(page.status).toBe(200)
    expect(page.body).not.toContain('devtools')
    expect(page.body).toContain('/__wear/client.js')
    expect(page.headers['content-security-policy']).toBe("frame-ancestors 'none'")
    expect((await request(server, '/__wear/devtools.js')).status).toBe(404)
    expect((await request(server, '/__wear/devtools.css')).status).toBe(404)
    const client = await request(server, '/__wear/client.js')
    expect(client.body).not.toContain('mountDevtools')
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('needs both files: one alone triggers the fallback', async () => {
    const dir = project()
    const partial = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-partial-'))
    fs.writeFileSync(path.join(partial, 'devtools.js'), DEVTOOLS_JS)
    const lines: string[] = []
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: partial,
      log: line => lines.push(line),
    })
    expect(lines.some(line => line.includes('inspector unavailable'))).toBe(true)
    expect((await request(server, '/__wear/devtools.js')).status).toBe(404)
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(partial, { recursive: true, force: true })
  })

  it('rejects an unknown skin or size and a missing entry', async () => {
    const dir = project()
    await expect(startDevServer(dir, { skin: 'tizen' as never })).rejects.toThrow(/skin/)
    await expect(startDevServer(dir, { size: 'huge' })).rejects.toThrow(/size/)
    fs.rmSync(path.join(dir, 'app/app.js'))
    await expect(startDevServer(dir, { port: 0 })).rejects.toThrow(/app\/app\.js/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})

describe('wear dev --embed', () => {
  let dir: string
  let toolsDir: string
  let lines: string[]
  const servers: DevServer[] = []

  const start = async (embed: boolean): Promise<DevServer> => {
    const server = await startDevServer(dir, {
      port: 0,
      embed,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: toolsDir,
      log: line => lines.push(line),
    })
    servers.push(server)
    return server
  }
  const embedToken = (server: DevServer): string =>
    new URL(server.embedUrl ?? '').searchParams.get('embed') ?? ''
  const CROSS = { 'Sec-Fetch-Site': 'cross-site' }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-embed-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    toolsDir = devtoolsFixture()
    lines = []
  })

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => server.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(toolsDir, { recursive: true, force: true })
  })

  it(
    'prints the page URL, then the embed URL, in their exact forms',
    async () => {
      const server = await start(true)
      const page = lines.indexOf(`wear dev: http://127.0.0.1:${server.port}/`)
      expect(page).toBeGreaterThan(-1)
      expect(lines[page + 1]).toMatch(
        new RegExp(`^embed: http://127\\.0\\.0\\.1:${server.port}/\\?embed=[0-9a-f]{48}$`),
      )
      expect(lines[page + 1]).toBe(`embed: ${server.embedUrl}`)
    },
    WAIT,
  )

  it(
    'prints no embed line and no embed URL without the flag',
    async () => {
      const server = await start(false)
      expect(server.embedUrl).toBeUndefined()
      expect(lines.some(line => line.startsWith('embed:'))).toBe(false)
      expect(lines).toContain(`wear dev: ${server.url}`)
    },
    WAIT,
  )

  it(
    'uses a new token on every start, distinct from the event token',
    async () => {
      const first = await start(true)
      const second = await start(true)
      expect(embedToken(first)).not.toBe(embedToken(second))
      const page = await request(first, '/')
      expect(page.body).not.toContain(embedToken(first))
    },
    WAIT,
  )

  it(
    'serves a cross-site navigation that carries the token, without framing headers',
    async () => {
      const server = await start(true)
      const res = await request(server, `/?embed=${embedToken(server)}`, { headers: CROSS })
      expect(res.status).toBe(200)
      expect(res.headers['x-frame-options']).toBeUndefined()
      expect(res.headers['content-security-policy']).toBeUndefined()
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toContain('/__wear/client.js')
    },
    WAIT,
  )

  it(
    'marks only the page served through the embed URL as embedded',
    async () => {
      const server = await start(true)
      const embeddedOf = (html: string): unknown => {
        const match = /<script type="application\/json" id="wear-config">(.*?)<\/script>/.exec(html)
        return (JSON.parse(match?.[1] ?? '{}') as { embedded?: unknown }).embedded
      }
      const framed = await request(server, `/?embed=${embedToken(server)}`, { headers: CROSS })
      expect(embeddedOf(framed.body)).toBe(true)
      expect(embeddedOf((await request(server, '/')).body)).toBeUndefined()
    },
    WAIT,
  )

  it(
    'refuses a missing, empty or wrong token on a cross-site request',
    async () => {
      const server = await start(true)
      const wrong = embedToken(server).replace(/./, c => (c === 'a' ? 'b' : 'a'))
      for (const query of [
        '',
        '?embed=',
        '?embed=wrong',
        `?embed=${wrong}`,
        `?embed=${embedToken(server)}0`,
      ]) {
        const res = await request(server, `/${query}`, { headers: CROSS })
        expect(res.status).toBe(403)
      }
    },
    WAIT,
  )

  it(
    'keeps refusing cross-site requests without the flag, whatever the query',
    async () => {
      const server = await start(false)
      const res = await request(server, '/?embed=0123', { headers: CROSS })
      expect(res.status).toBe(403)
      const plain = await request(server, '/?embed=0123')
      expect(plain.headers['x-frame-options']).toBe('DENY')
      expect(plain.headers['content-security-policy']).toBe("frame-ancestors 'none'")
    },
    WAIT,
  )

  it(
    'does not extend the exception to other routes or to the Host check',
    async () => {
      const server = await start(true)
      const embed = embedToken(server)
      for (const route of ['/__wear/app.js', '/__wear/client.js', '/__wear/devtools.js']) {
        const res = await request(server, `${route}?embed=${embed}`, { headers: CROSS })
        expect(res.status).toBe(403)
      }
      const host = await request(server, `/?embed=${embed}`, { headers: { Host: 'evil.example' } })
      expect(host.status).toBe(403)
      const put = await request(server, `/?embed=${embed}`, { method: 'PUT', headers: CROSS })
      expect(put.status).toBe(403)
    },
    WAIT,
  )

  it(
    'does not unlock the event and log routes with the embed token',
    async () => {
      const server = await start(true)
      const embed = embedToken(server)
      expect((await request(server, `/__wear/events?token=${embed}`)).status).toBe(403)
      expect(
        (await request(server, `/__wear/events?token=${embed}`, { headers: CROSS })).status,
      ).toBe(403)
      const post = await request(server, `/__wear/log?token=${embed}`, {
        method: 'POST',
        headers: { Origin: `http://127.0.0.1:${server.port}` },
        body: '[]',
      })
      expect(post.status).toBe(403)
      expect((await request(server, `/__wear/events?embed=${embed}`)).status).toBe(403)
      expect(
        (
          await request(server, `/__wear/command?token=${embed}`, {
            method: 'POST',
            headers: { Origin: `http://127.0.0.1:${server.port}` },
            body: '{"type":"back"}',
          })
        ).status,
      ).toBe(403)
    },
    WAIT,
  )

  it(
    'prints the tools line after the embed URL, with the token of the page routes',
    async () => {
      const server = await start(true)
      const at = lines.indexOf(`embed: ${server.embedUrl}`)
      const token = tokenOf((await request(server, '/')).body)
      expect(lines[at + 1]).toBe(`tools: http://127.0.0.1:${server.port} ${token}`)
      expect(token).not.toBe(embedToken(server))
      expect(token).not.toBe(server.deviceToken)
    },
    WAIT,
  )

  it(
    'prints no tools line without the flag',
    async () => {
      await start(false)
      expect(lines.some(line => line.startsWith('tools:'))).toBe(false)
    },
    WAIT,
  )

  it(
    'passes a navigate or back command to the connected pages, not to editor streams',
    async () => {
      const server = await start(true)
      const token = tokenOf((await request(server, '/')).body)
      const origin = { Origin: `http://127.0.0.1:${server.port}` }
      const post = (body: string, headers: Record<string, string> = origin) =>
        request(server, `/__wear/command?token=${token}`, { method: 'POST', headers, body })
      const page = openEvents(server, token)
      const editor = openStream(server, `/__wear/events?token=${token}&client=observer`)
      await page.waitFor('sessions')
      await editor.until(() => editor.data().length >= 2)
      const command = { type: 'navigate', screenId: 'detail', params: { id: 'run' } }
      expect((await post(JSON.stringify(command))).status).toBe(204)
      expect((await page.waitFor('command')).command).toEqual(command)
      const from = page.messages.length
      expect((await post('{"type":"back"}')).status).toBe(204)
      expect((await page.waitFor('command', from)).command).toEqual({ type: 'back' })
      expect(editor.data().some(message => (message as { type: string }).type === 'command')).toBe(
        false,
      )
      // Refused: another command, a malformed one, no Origin, a wrong token.
      for (const body of [
        '{"type":"setState","partial":{}}',
        '{"type":"navigate","screenId":""}',
        '{"type":"navigate","screenId":"x","params":[1]}',
        'not json',
      ]) {
        expect((await post(body)).status).toBe(400)
      }
      expect((await post('{"type":"back"}', {})).status).toBe(403)
      const wrong = await request(server, `/__wear/command?token=${'0'.repeat(48)}`, {
        method: 'POST',
        headers: origin,
        body: '{"type":"back"}',
      })
      expect(wrong.status).toBe(403)
      page.close()
      editor.close()
    },
    WAIT,
  )

  it(
    'holds a command for the next page while no page is connected',
    async () => {
      const server = await start(true)
      const token = tokenOf((await request(server, '/')).body)
      const editor = openStream(server, `/__wear/events?token=${token}&client=observer`)
      await editor.until(() => editor.data().length >= 2)
      const held = await request(server, `/__wear/command?token=${token}`, {
        method: 'POST',
        headers: { Origin: `http://127.0.0.1:${server.port}` },
        body: '{"type":"navigate","screenId":"settings"}',
      })
      expect(held.status).toBe(202)
      const first = openEvents(server, token)
      expect((await first.waitFor('command')).command).toEqual({
        type: 'navigate',
        screenId: 'settings',
      })
      // Delivered once: the next page does not get it again.
      const second = openEvents(server, token)
      await second.waitFor('sessions')
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(second.messages.some(message => message.type === 'command')).toBe(false)
      first.close()
      second.close()
      editor.close()
    },
    WAIT,
  )
})

describe('parsePageCommand', () => {
  it('keeps navigate with a screen id and optional object params, and back', () => {
    expect(parsePageCommand({ type: 'back', extra: 1 })).toEqual({ type: 'back' })
    expect(parsePageCommand({ type: 'navigate', screenId: 'home' })).toEqual({
      type: 'navigate',
      screenId: 'home',
    })
    expect(parsePageCommand({ type: 'navigate', screenId: 'a', params: { x: [1] } })).toEqual({
      type: 'navigate',
      screenId: 'a',
      params: { x: [1] },
    })
  })

  it('refuses every other shape', () => {
    for (const value of [
      null,
      [],
      'back',
      { type: 'dispatchAction', handlerId: 'h' },
      { type: 'navigate' },
      { type: 'navigate', screenId: '' },
      { type: 'navigate', screenId: 'x'.repeat(201) },
      { type: 'navigate', screenId: 3 },
      { type: 'navigate', screenId: 'a', params: null },
      { type: 'navigate', screenId: 'a', params: 'x' },
    ]) {
      expect(parsePageCommand(value)).toBeUndefined()
    }
  })
})

interface Frame {
  data?: unknown
  comment?: string
}

/** A server-sent event stream that records data frames and comment lines. */
const openStream = (server: DevServer, target: string, headers?: Record<string, string>) => {
  const frames: Frame[] = []
  let buffer = ''
  let status = 0
  let response: http.IncomingMessage | undefined
  let ended = false
  const waiters: (() => void)[] = []
  const wake = (): void => waiters.splice(0).forEach(fn => fn())
  const req = http.request(
    { host: '127.0.0.1', port: server.port, path: target, headers, agent: false },
    res => {
      response = res
      status = res.statusCode ?? 0
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        buffer += chunk
        let at: number
        while ((at = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, at)
          buffer = buffer.slice(at + 2)
          if (frame.startsWith('data: ')) {
            frames.push({ data: JSON.parse(frame.slice(6)) })
          } else if (frame.startsWith(':')) {
            frames.push({ comment: frame.slice(1).trim() })
          }
        }
        wake()
      })
      res.on('end', () => {
        ended = true
        wake()
      })
      res.on('close', () => {
        ended = true
        wake()
      })
      wake()
    },
  )
  req.on('error', () => undefined)
  req.end()
  const until = (check: () => boolean): Promise<void> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('condition not met')), WAIT)
      const test = (): void => {
        if (check()) {
          clearTimeout(timer)
          resolve()
        } else {
          waiters.push(test)
        }
      }
      test()
    })
  const data = (): unknown[] =>
    frames.filter(frame => frame.data !== undefined).map(frame => frame.data)
  return {
    frames,
    data,
    status: () => status,
    ended: () => ended,
    until,
    close: () => {
      req.destroy()
      response?.destroy()
    },
  }
}

describe('wear dev device sessions', () => {
  let dir: string
  let toolsDir: string
  let lines: string[]
  const servers: DevServer[] = []
  const closers: (() => void)[] = []
  const track = <T extends { close(): void }>(item: T): T => {
    closers.push(() => item.close())
    return item
  }

  const start = async (
    extra: Partial<Parameters<typeof startDevServer>[1]> = {},
  ): Promise<{ server: DevServer; token: string; origin: string }> => {
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: toolsDir,
      log: line => lines.push(line),
      ...extra,
    })
    servers.push(server)
    return {
      server,
      token: tokenOf((await request(server, '/')).body),
      origin: `http://127.0.0.1:${server.port}`,
    }
  }

  const device = (
    server: DevServer,
    route: string,
    query: Record<string, string | number | undefined>,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<Response> => {
    const search = Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
      .join('&')
    return request(server, `/__wear/device/${route}${search ? `?${search}` : ''}`, init)
  }

  const hello = async (
    server: DevServer,
    clientId = 'client-1',
    extra: Record<string, unknown> = {},
  ): Promise<string> => {
    const res = await device(
      server,
      'hello',
      { token: server.deviceToken },
      {
        method: 'POST',
        body: JSON.stringify({
          clientId,
          platform: 'watchos',
          appId: 'com.example.dev',
          name: 'Test watch',
          protocolVersion: 1,
          ...extra,
        }),
      },
    )
    expect(res.status).toBe(200)
    return (JSON.parse(res.body) as { sessionId: string }).sessionId
  }

  const post = (server: DevServer, session: string, events: unknown[]): Promise<Response> =>
    device(
      server,
      'events',
      { token: server.deviceToken, session },
      { method: 'POST', body: JSON.stringify(events) },
    )

  const evt = (n: number): { type: string; at: number; level: string; message: string } => ({
    type: 'log',
    at: n,
    level: 'info',
    message: `m${n}`,
  })

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-dev-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    toolsDir = devtoolsFixture()
    lines = []
  })

  afterEach(async () => {
    closers.splice(0).forEach(close => close())
    await Promise.all(servers.splice(0).map(server => server.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(toolsDir, { recursive: true, force: true })
  })

  it(
    'relays events from a device to the tool stream, buffered ones first, then live, in order',
    async () => {
      const { server, token } = await start()
      const session = await hello(server)
      expect((await post(server, session, [evt(1), evt(2)])).status).toBe(204)
      const stream = track(
        openStream(server, `/__wear/sessions/events?token=${token}&session=${session}`),
      )
      await stream.until(() => stream.data().length === 2)
      expect((await post(server, session, [evt(3)])).status).toBe(204)
      expect((await post(server, session, [evt(4), { bad: true }, evt(5)])).status).toBe(204)
      await stream.until(() => stream.data().length === 5)
      expect(stream.data().map(event => (event as { at: number }).at)).toEqual([1, 2, 3, 4, 5])
      expect(stream.status()).toBe(200)
      expect(stream.frames[0]).toEqual({ comment: 'connected' })
    },
    WAIT,
  )

  it(
    'answers hello with a session id and the poll interval, and reuses it for the same client',
    async () => {
      const { server } = await start({ sessions: { pollMs: 1234 } })
      const res = await device(
        server,
        'hello',
        { token: server.deviceToken },
        {
          method: 'POST',
          body: JSON.stringify({ clientId: 'a', platform: 'wearos', protocolVersion: 1 }),
        },
      )
      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toContain('application/json')
      const body = JSON.parse(res.body) as { sessionId: string; pollMs: number }
      expect(body.pollMs).toBe(1234)
      expect(await hello(server, 'a')).toBe(body.sessionId)
      expect(await hello(server, 'b')).not.toBe(body.sessionId)
    },
    WAIT,
  )

  it(
    'refuses a command to a session of another developer-tools protocol with the message the inspector shows',
    async () => {
      const { server, token, origin } = await start()
      const session = await hello(server, 'old-app', { protocolVersion: 2 })
      expect(server.sessions.list().map(item => item.id)).toContain(session)
      const res = await request(
        server,
        `/__wear/sessions/commands?token=${token}&session=${session}`,
        {
          method: 'POST',
          headers: { Origin: origin },
          body: JSON.stringify({ type: 'back' }),
        },
      )
      expect(res.status).toBe(409)
      expect(JSON.parse(res.body)).toEqual({
        error: 'incompatible-session',
        message: devtoolsMismatchMessage(2),
      })
      expect(server.sessions.stats(session)).toMatchObject({ queued: 0 })
    },
    WAIT,
  )

  it(
    'delivers a command to a waiting long-poll and queues it when nobody waits',
    async () => {
      const { server, token, origin } = await start()
      const session = await hello(server)
      const sendCommand = (command: unknown): Promise<Response> =>
        request(server, `/__wear/sessions/commands?token=${token}&session=${session}`, {
          method: 'POST',
          headers: { Origin: origin },
          body: JSON.stringify(command),
        })

      const waiting = device(
        server,
        'commands',
        { token: server.deviceToken, session, wait: 10 },
        {},
      )
      await new Promise(resolve => setTimeout(resolve, 50))
      expect((await sendCommand({ type: 'back' })).status).toBe(204)
      const first = await waiting
      expect(first.status).toBe(200)
      expect(JSON.parse(first.body)).toEqual([{ type: 'back' }])

      expect((await sendCommand({ type: 'requestSnapshot' })).status).toBe(204)
      expect(
        (await sendCommand({ type: 'dispatchAction', handlerId: 'h1', renderId: 4 })).status,
      ).toBe(204)
      const next = await device(server, 'commands', { token: server.deviceToken, session }, {})
      expect(JSON.parse(next.body)).toEqual([
        { type: 'requestSnapshot' },
        { type: 'dispatchAction', handlerId: 'h1', renderId: 4 },
      ])
      const empty = await device(server, 'commands', { token: server.deviceToken, session }, {})
      expect(JSON.parse(empty.body)).toEqual([])
    },
    WAIT,
  )

  it(
    'ends a wait after the requested seconds, capped at 25',
    async () => {
      const { server } = await start()
      const session = await hello(server)
      const started = Date.now()
      const res = await device(
        server,
        'commands',
        { token: server.deviceToken, session, wait: 0.2 },
        {},
      )
      expect(JSON.parse(res.body)).toEqual([])
      expect(Date.now() - started).toBeGreaterThanOrEqual(150)
      // A cap is applied to an oversized or invalid wait; the request is not refused.
      const invalid = await device(
        server,
        'commands',
        { token: server.deviceToken, session, wait: 'abc' },
        {},
      )
      expect(invalid.status).toBe(200)
    },
    WAIT,
  )

  it(
    'releases the waiter of a long-poll whose socket closes',
    async () => {
      const { server, token, origin } = await start()
      const session = await hello(server)
      const aborted = new Promise<void>(resolve => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: server.port,
            path: `/__wear/device/commands?token=${server.deviceToken}&session=${session}&wait=20`,
            agent: false,
          },
          () => undefined,
        )
        req.on('error', () => resolve())
        req.end()
        setTimeout(() => req.destroy(), 100)
      })
      await aborted
      await new Promise(resolve => setTimeout(resolve, 100))
      await request(server, `/__wear/sessions/commands?token=${token}&session=${session}`, {
        method: 'POST',
        headers: { Origin: origin },
        body: JSON.stringify({ type: 'back' }),
      })
      const next = await device(server, 'commands', { token: server.deviceToken, session }, {})
      expect(JSON.parse(next.body)).toEqual([{ type: 'back' }])
    },
    WAIT,
  )

  it(
    'answers 404 with a JSON error for an unknown session, so a client can say hello again',
    async () => {
      const { server } = await start()
      for (const [route, init] of [
        ['events', { method: 'POST', body: '[]' }],
        ['commands', {}],
      ] as const) {
        const res = await device(
          server,
          route,
          { token: server.deviceToken, session: 'missing' },
          init,
        )
        expect(res.status).toBe(404)
        expect(res.headers['content-type']).toContain('application/json')
        expect(JSON.parse(res.body)).toEqual({ error: 'unknown-session' })
      }
      const noSession = await device(server, 'commands', { token: server.deviceToken }, {})
      expect(noSession.status).toBe(404)
    },
    WAIT,
  )

  it(
    'checks the token, method, Host, Sec-Fetch-Site and Origin on every device route',
    async () => {
      const { server, token } = await start()
      const session = await hello(server)
      const routes: [string, string][] = [
        ['hello', 'POST'],
        ['events', 'POST'],
        ['commands', 'GET'],
      ]
      const body = (route: string): string =>
        route === 'hello'
          ? JSON.stringify({ clientId: 'x', platform: 'watchos', protocolVersion: 1 })
          : '[]'
      const call = (
        route: string,
        method: string,
        tokenValue: string | undefined,
        headers?: Record<string, string>,
      ): Promise<Response> =>
        device(
          server,
          route,
          { token: tokenValue, session },
          { method, headers, body: method === 'POST' ? body(route) : undefined },
        )

      for (const [route, method] of routes) {
        expect((await call(route, method, server.deviceToken)).status).toBeLessThan(300)
        // Token: missing, empty, wrong, and the page token.
        for (const bad of [undefined, '', 'wrong', token, server.deviceToken + '0']) {
          expect((await call(route, method, bad)).status).toBe(403)
        }
        // Host: another name is refused, the emulator's alias is accepted.
        expect(
          (await call(route, method, server.deviceToken, { Host: 'evil.example' })).status,
        ).toBe(403)
        expect(
          (await call(route, method, server.deviceToken, { Host: `10.0.2.2:${server.port}` }))
            .status,
        ).toBeLessThan(300)
        expect((await call(route, method, server.deviceToken, { Host: '10.0.2.2:1' })).status).toBe(
          403,
        )
        // A browser is not a device.
        for (const site of ['same-origin', 'same-site', 'cross-site', 'none']) {
          expect(
            (await call(route, method, server.deviceToken, { 'Sec-Fetch-Site': site })).status,
          ).toBe(403)
        }
        expect(
          (await call(route, method, server.deviceToken, { Origin: 'http://evil.example' })).status,
        ).toBe(403)
        // Other methods.
        const other = method === 'POST' ? 'GET' : 'POST'
        expect((await call(route, other, server.deviceToken)).status).toBe(405)
      }
    },
    WAIT,
  )

  it(
    'accepts the emulator host only on device routes',
    async () => {
      const { server, token, origin } = await start()
      const host = { Host: `10.0.2.2:${server.port}` }
      for (const target of [
        '/',
        '/__wear/app.js',
        `/__wear/events?token=${token}`,
        `/__wear/sessions/events?token=${token}&session=x`,
      ]) {
        expect((await request(server, target, { headers: host })).status).toBe(403)
      }
      const post = await request(server, `/__wear/sessions/commands?token=${token}&session=x`, {
        method: 'POST',
        headers: { ...host, Origin: origin },
        body: '{}',
      })
      expect(post.status).toBe(403)
    },
    WAIT,
  )

  it(
    'rejects malformed, oversized and mistyped device bodies without throwing',
    async () => {
      const { server } = await start()
      const session = await hello(server)
      const q = { token: server.deviceToken, session }
      const run = (route: string, body: string) =>
        device(server, route, route === 'hello' ? { token: server.deviceToken } : q, {
          method: 'POST',
          body,
        })
      expect((await run('hello', '{nope')).status).toBe(400)
      expect((await run('hello', '[]')).status).toBe(400)
      expect((await run('hello', '{"clientId":"c"}')).status).toBe(400)
      expect((await run('hello', JSON.stringify({ big: 'x'.repeat(8 * 1024) }))).status).toBe(413)
      expect((await run('events', '{nope')).status).toBe(400)
      expect(JSON.parse((await run('events', '{nope')).body)).toEqual({ error: 'malformed-json' })
      expect((await run('events', '{}')).status).toBe(400)
      expect((await run('events', JSON.stringify([evt(1), 7, null]))).status).toBe(204)
      const big = JSON.stringify([{ type: 'log', at: 1, message: 'x'.repeat(300 * 1024) }])
      const tooBig = await run('events', big)
      expect(tooBig.status).toBe(413)
      // The server still answers afterwards.
      expect((await run('events', '[]')).status).toBe(204)
    },
    WAIT,
  )

  it(
    'guards the tool routes with the page token and the Origin rule, not the device token',
    async () => {
      const { server, token, origin } = await start()
      const session = await hello(server)
      const events = (t: string | undefined, headers?: Record<string, string>) =>
        request(server, `/__wear/sessions/events?token=${t ?? ''}&session=${session}`, {
          headers,
        })
      const command = (t: string, headers?: Record<string, string>, body = '{"type":"back"}') =>
        request(server, `/__wear/sessions/commands?token=${t}&session=${session}`, {
          method: 'POST',
          headers,
          body,
        })

      for (const bad of [undefined, 'wrong', server.deviceToken]) {
        expect((await events(bad)).status).toBe(403)
        expect((await command(bad ?? '', { Origin: origin })).status).toBe(403)
      }
      expect((await events(token, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403)
      expect((await events(token, { Host: 'evil.example' })).status).toBe(403)
      expect((await command(token)).status).toBe(403)
      expect((await command(token, { Origin: 'http://evil.example' })).status).toBe(403)
      expect((await command(token, { Origin: origin, 'Sec-Fetch-Site': 'same-site' })).status).toBe(
        403,
      )
      expect((await command(token, { Origin: origin })).status).toBe(204)
      // The page's own event stream does not accept the device token.
      expect((await request(server, `/__wear/events?token=${server.deviceToken}`)).status).toBe(403)
      // The device token also differs from the page and embed tokens.
      expect(server.deviceToken).not.toBe(token)
      expect(server.deviceToken).toMatch(/^[0-9a-f]{48}$/)
    },
    WAIT,
  )

  it(
    'rejects bad tool commands: malformed, oversized, untyped, unknown session',
    async () => {
      const { server, token, origin } = await start()
      const session = await hello(server)
      const send = (body: string, id = session) =>
        request(server, `/__wear/sessions/commands?token=${token}&session=${id}`, {
          method: 'POST',
          headers: { Origin: origin },
          body,
        })
      expect((await send('{nope')).status).toBe(400)
      expect((await send('{"nope":1}')).status).toBe(400)
      expect((await send('[]')).status).toBe(400)
      expect((await send(JSON.stringify({ type: 'x', pad: 'x'.repeat(70 * 1024) }))).status).toBe(
        413,
      )
      const unknown = await send('{"type":"back"}', 'missing')
      expect(unknown.status).toBe(404)
      expect(JSON.parse(unknown.body)).toEqual({ error: 'unknown-session' })
      const stream = await request(server, `/__wear/sessions/events?token=${token}&session=missing`)
      expect(stream.status).toBe(404)
      expect(
        (
          await request(server, `/__wear/sessions/events?token=${token}&session=${session}`, {
            method: 'POST',
            headers: { Origin: origin },
            body: '{}',
          })
        ).status,
      ).toBe(404)
    },
    WAIT,
  )

  it(
    'sends the session list on the page stream when connecting, on hello and on removal',
    async () => {
      const { server, token } = await start({
        sessions: { sweepMs: 20, registry: { idleMs: 80, removeMs: 400 } },
      })
      const events = openEvents(server, token)
      const first = await events.waitFor('sessions')
      expect(first.sessions).toEqual([])
      const from = events.messages.length

      const id = await hello(server)
      await new Promise(resolve => setTimeout(resolve, 30))
      const added = events.messages.slice(from).find(m => m.type === 'sessions')
      expect(added?.sessions).toEqual([
        expect.objectContaining({
          id,
          platform: 'watchos',
          appId: 'com.example.dev',
          name: 'Test watch',
          status: 'connected',
        }),
      ])

      const until = async (check: () => boolean): Promise<void> => {
        const end = Date.now() + WAIT
        while (!check() && Date.now() < end) {
          await new Promise(resolve => setTimeout(resolve, 20))
        }
        expect(check()).toBe(true)
      }
      const latest = (): { id: string; status: string }[] => {
        const all = events.messages.filter(m => m.type === 'sessions')
        return (all[all.length - 1]?.sessions ?? []) as { id: string; status: string }[]
      }
      await until(() => latest()[0]?.status === 'idle')
      await until(() => latest().length === 0)
      expect((await post(server, id, [evt(1)])).status).toBe(404)

      // A client that connects later gets the current list at once.
      const second = openEvents(server, token)
      expect((await second.waitFor('sessions')).sessions).toEqual([])
      second.close()
      events.close()
    },
    WAIT * 2,
  )

  it(
    'ends the tool stream of a session that is removed',
    async () => {
      const { server, token } = await start({
        sessions: { sweepMs: 20, registry: { idleMs: 50, removeMs: 150 } },
      })
      const session = await hello(server)
      const stream = track(
        openStream(server, `/__wear/sessions/events?token=${token}&session=${session}`),
      )
      await stream.until(() => stream.status() === 200)
      await stream.until(() => stream.ended())
    },
    WAIT,
  )

  it(
    'keeps a session alive while the device keeps asking',
    async () => {
      const { server } = await start({
        sessions: { sweepMs: 20, registry: { idleMs: 60, removeMs: 200 } },
      })
      const session = await hello(server)
      for (let i = 0; i < 8; i++) {
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(
          (await device(server, 'commands', { token: server.deviceToken, session }, {})).status,
        ).toBe(200)
      }
    },
    WAIT,
  )

  it(
    'prints the device line only with --devices, in the form "device: <base url> <token>"',
    async () => {
      const without = await start()
      expect(lines.some(line => line.startsWith('device:'))).toBe(false)
      expect(lines.join('\n')).not.toContain(without.server.deviceToken)
      expect(without.server.deviceToken).toMatch(/^[0-9a-f]{48}$/)
      lines.length = 0

      const withFlag = await start({ devices: true })
      const line = lines.find(item => item.startsWith('device: '))
      expect(line).toBe(
        `device: http://127.0.0.1:${withFlag.server.port} ${withFlag.server.deviceToken}`,
      )
      expect(line).toMatch(/^device: http:\/\/127\.0\.0\.1:\d+ [0-9a-f]{48}$/)
      expect(withFlag.server.deviceToken).not.toBe(without.server.deviceToken)
      // The page URL line stays free of the token.
      expect(lines.find(item => item.startsWith('wear dev: '))).not.toContain(
        withFlag.server.deviceToken,
      )
    },
    WAIT,
  )

  it(
    'serves the relay settings to the page client and keeps the device token out of the page',
    async () => {
      const { server, token } = await start()
      const page = await request(server, '/')
      expect(page.body).toContain(`/__wear/sessions/events?token=${token}`)
      expect(page.body).toContain(`/__wear/sessions/commands?token=${token}`)
      expect(page.body).not.toContain(server.deviceToken)
      const client = await request(server, '/__wear/client.js')
      expect(client.body).toContain('createRelayAdapter')
      expect(client.body).toContain('withMirror')
      expect(client.body).not.toContain(server.deviceToken)
      // The browser's DevTools panel reads the listed sessions and their routes in the page.
      expect(client.body).toContain('__WEAR_DEV_SESSIONS__')
    },
    WAIT,
  )

  it(
    'ends long-polls and streams on close and frees the port',
    async () => {
      const { server, token } = await start()
      const session = await hello(server)
      const stream = track(
        openStream(server, `/__wear/sessions/events?token=${token}&session=${session}`),
      )
      const page = track(openStream(server, `/__wear/events?token=${token}`))
      await stream.until(() => stream.status() === 200)
      await page.until(() => page.status() === 200)
      const poll = device(server, 'commands', { token: server.deviceToken, session, wait: 25 }, {})
      await new Promise(resolve => setTimeout(resolve, 50))
      const closing = server.close()
      const res = await poll
      expect(res.status).toBe(200)
      expect(JSON.parse(res.body)).toEqual([])
      await closing
      await stream.until(() => stream.ended())
      await page.until(() => page.ended())
      const free = await new Promise<boolean>(resolve => {
        const probe = net.createServer()
        probe.once('error', () => resolve(false))
        probe.listen(server.port, '127.0.0.1', () => probe.close(() => resolve(true)))
      })
      expect(free).toBe(true)
    },
    WAIT,
  )
})

describe('wear dev source positions and the editor', () => {
  let dir: string
  let outside: string
  let server: DevServer
  let lines: string[]
  let token: string
  let build: string
  let toolsDir: string
  let clock: number
  let launched: { command: string; args: string[]; options: SpawnOptions }[]
  let children: EventEmitter[]

  const bundleUrl = (): string => `http://127.0.0.1:${server.port}/__wear/app.js`
  const origin = (): Record<string, string> => ({ Origin: `http://127.0.0.1:${server.port}` })
  const post = (route: string, body: unknown, headers: Record<string, string> = origin()) =>
    request(server, `/__wear/${route}?token=${token}`, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  /** The position of a unique token in the bundle the server serves. */
  const positionOf = async (marker: string): Promise<{ line: number; column: number }> => {
    const code = (await request(server, '/__wear/app.js')).body.split('\n')
    const line = code.findIndex(text => text.includes(marker))
    if (line < 0) {
      throw new Error(`"${marker}" is not in the bundle`)
    }
    return { line: line + 1, column: code[line].indexOf(marker) + 1 }
  }
  const resolve = async (frames: unknown[], id: string = build) => {
    const res = await post('resolve', { build: id, frames })
    return {
      status: res.status,
      frames: (JSON.parse(res.body || '{}') as { frames?: unknown[] }).frames,
    }
  }

  const start = async (options: Partial<Parameters<typeof startDevServer>[1]> = {}) => {
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: toolsDir,
      log: line => lines.push(line),
      editor: 'code',
      editorHost: {
        env: {},
        onPath: () => false,
        now: () => clock,
        spawn: (command: string, args: string[], spawnOptions: SpawnOptions): ChildProcess => {
          launched.push({ command, args, options: spawnOptions })
          const child = Object.assign(new EventEmitter(), { unref: () => undefined })
          children.push(child)
          return child as unknown as ChildProcess
        },
      },
      ...options,
    })
    const page = (await request(server, '/')).body
    token = tokenOf(page)
    build = /"buildId":"(\d+)"/.exec(page)?.[1] ?? ''
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-pos-'))
    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-out-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    fs.writeFileSync(
      path.join(dir, 'app/app.js'),
      "import { shout } from './helper'\nglobalThis.flag = shout('MARK_APP')\n",
    )
    fs.writeFileSync(
      path.join(dir, 'app/helper.js'),
      "// helper\nexport const shout = text => text + 'MARK_HELPER'\n",
    )
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'app/link.js'))
    toolsDir = devtoolsFixture()
    lines = []
    launched = []
    children = []
    clock = 1_000_000
    await start()
  }, WAIT)

  afterEach(async () => {
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(outside, { recursive: true, force: true })
    fs.rmSync(toolsDir, { recursive: true, force: true })
  })

  it('resolves positions of the current build to the developer source', async () => {
    const helper = await positionOf('"MARK_HELPER"')
    const app = await positionOf('"MARK_APP"')
    const answer = await resolve([
      { url: bundleUrl(), ...helper },
      { url: bundleUrl(), ...app },
    ])
    expect(answer.status).toBe(200)
    expect(answer.frames).toEqual([
      expect.objectContaining({ file: 'app/helper.js', line: 2, inProject: true }),
      expect.objectContaining({ file: 'app/app.js', line: 2, inProject: true }),
    ])
    expect(JSON.stringify(answer.frames)).not.toContain(os.tmpdir())
  })

  it('answers null for a stale build, a foreign url and nonsense positions', async () => {
    const helper = await positionOf('"MARK_HELPER"')
    const good = { url: bundleUrl(), ...helper }
    expect((await resolve([good], String(Number(build) + 5))).frames).toEqual([null])
    expect((await resolve([good], '')).frames).toEqual([null])
    const answer = await resolve([
      { url: 'http://127.0.0.1:1/__wear/app.js', ...helper },
      { url: 'http://evil.example/__wear/app.js', ...helper },
      { url: `${bundleUrl()}?x=1`, ...helper },
      { url: bundleUrl(), line: 0, column: 1 },
      { url: bundleUrl(), line: 1e6, column: 1 },
      { url: bundleUrl(), line: helper.line, column: 100000 },
      { url: bundleUrl(), line: 'a', column: 1 },
      { url: 7, line: 1, column: 1 },
      null,
      'text',
    ])
    expect(answer.frames).toEqual(Array(10).fill(null))
  })

  it(
    'does not resolve a position of an older build against the new bundle',
    async () => {
      const events = openEvents(server, token)
      await events.waitFor('build-ok')
      const from = events.messages.length
      const old = build
      const helper = await positionOf('"MARK_HELPER"')
      fs.writeFileSync(
        path.join(dir, 'app/helper.js'),
        "// helper\n// moved\nexport const shout = text => text + 'MARK_HELPER'\n",
      )
      const reload = await events.waitFor('reload', from)
      events.close()
      expect((await resolve([{ url: bundleUrl(), ...helper }], old)).frames).toEqual([null])
      const moved = await positionOf('"MARK_HELPER"')
      const now = await resolve([{ url: bundleUrl(), ...moved }], String(reload.id))
      expect(now.frames).toEqual([expect.objectContaining({ file: 'app/helper.js', line: 3 })])
    },
    WAIT * 2,
  )

  it('limits the frames and the body of the resolve route', async () => {
    const frame = { url: bundleUrl(), line: 1, column: 1 }
    expect((await resolve(Array(100).fill(frame))).frames).toHaveLength(100)
    expect((await post('resolve', { build, frames: Array(101).fill(frame) })).status).toBe(400)
    expect((await post('resolve', 'not json')).status).toBe(400)
    expect((await post('resolve', [])).status).toBe(400)
    expect((await post('resolve', { build })).status).toBe(400)
    const big = await post('resolve', { build, frames: [], pad: 'x'.repeat(70 * 1024) })
    expect(big.status).toBe(413)
  })

  it('applies the token, Origin, Host and cross-site checks to resolve and open', async () => {
    for (const route of ['resolve', 'open']) {
      const body = JSON.stringify({ build, frames: [], file: 'app/app.js', line: 1 })
      const url = `/__wear/${route}`
      expect((await request(server, url, { method: 'POST', headers: origin(), body })).status).toBe(
        403,
      )
      expect(
        (await request(server, `${url}?token=wrong`, { method: 'POST', headers: origin(), body }))
          .status,
      ).toBe(403)
      expect(
        (await request(server, `${url}?token=${token}`, { method: 'POST', body })).status,
      ).toBe(403)
      expect(
        (
          await request(server, `${url}?token=${token}`, {
            method: 'POST',
            headers: { Origin: 'http://evil.example' },
            body,
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await request(server, `${url}?token=${token}`, {
            method: 'POST',
            headers: { ...origin(), Host: 'evil.example' },
            body,
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await request(server, `${url}?token=${token}`, {
            method: 'POST',
            headers: { ...origin(), 'Sec-Fetch-Site': 'cross-site' },
            body,
          })
        ).status,
      ).toBe(403)
      expect((await request(server, `${url}?token=${token}`)).status).toBe(404)
    }
    expect(launched).toHaveLength(0)
  })

  it('opens a file the resolver produced, at its position, with the editor from the option', async () => {
    const res = await post('open', { file: 'app/helper.js', line: 2, column: 7 })
    expect(res.status).toBe(204)
    expect(launched).toHaveLength(1)
    expect(launched[0].command).toBe('code')
    expect(launched[0].args).toEqual(['--goto', `${fs.realpathSync(dir)}/app/helper.js:2:7`])
    expect(launched[0].options).toMatchObject({ detached: true, stdio: 'ignore', shell: false })
  })

  it('defaults the column and rejects positions that are not whole numbers from 1', async () => {
    expect((await post('open', { file: 'app/app.js', line: 3 })).status).toBe(204)
    expect(launched[0].args[1]).toMatch(/app\/app\.js:3:1$/)
    clock += 1000
    for (const bad of [
      { file: 'app/app.js' },
      { file: 'app/app.js', line: 0 },
      { file: 'app/app.js', line: 1.5 },
      { file: 'app/app.js', line: '2' },
      { file: 'app/app.js', line: 2, column: 0 },
      { file: 'app/app.js', line: 1e9 },
    ]) {
      expect((await post('open', bad)).status).toBe(400)
    }
    expect((await post('open', 'nope')).status).toBe(400)
    expect(launched).toHaveLength(1)
  })

  it('rejects traversal, absolute paths, links out, directories, missing files and files outside the bundle', async () => {
    const attempts = [
      '../secret.txt',
      'app/../../secret.txt',
      'app/../app/app.js',
      path.join(outside, 'secret.txt'),
      path.join(dir, 'app/app.js'),
      'app/link.js',
      'app',
      'app/missing.js',
      'package.json',
      'wear.config.json',
      '',
      7,
      null,
    ]
    for (const file of attempts) {
      const res = await post('open', { file, line: 1 })
      expect([file, res.status, res.body]).toEqual([file, 404, 'Not found\n'])
    }
    expect(launched).toHaveLength(0)
  })

  it('takes nothing but a file and a position from the request', async () => {
    const res = await post('open', {
      file: 'app/app.js',
      line: 1,
      editor: 'rm',
      args: ['-rf', '/'],
      command: 'rm',
    })
    expect(res.status).toBe(204)
    expect(launched[0].command).toBe('code')
    expect(launched[0].args).toEqual(['--goto', `${fs.realpathSync(dir)}/app/app.js:1:1`])
  })

  it('launches at most once in 500 ms', async () => {
    expect((await post('open', { file: 'app/app.js', line: 1 })).status).toBe(204)
    clock += 499
    expect((await post('open', { file: 'app/app.js', line: 1 })).status).toBe(429)
    clock += 1
    expect((await post('open', { file: 'app/app.js', line: 1 })).status).toBe(204)
    expect(launched).toHaveLength(2)
  })

  it('reports a launch that cannot start once in the terminal', async () => {
    await post('open', { file: 'app/app.js', line: 1 })
    children[0].emit('error', Object.assign(new Error('spawn code ENOENT'), { code: 'ENOENT' }))
    clock += 1000
    await post('open', { file: 'app/app.js', line: 1 })
    children[1].emit('error', Object.assign(new Error('spawn code ENOENT'), { code: 'ENOENT' }))
    expect(lines.filter(line => line.startsWith('could not start the editor'))).toEqual([
      'could not start the editor "code" (ENOENT). Check --editor or WEAR_EDITOR.',
    ])
  })

  it('answers 501 with the way to set an editor when none is configured', async () => {
    await server.close()
    await start({ editor: undefined })
    const res = await post('open', { file: 'app/app.js', line: 1 })
    expect(res.status).toBe(501)
    expect(res.body).toContain('--editor')
    expect(res.body).toContain('WEAR_EDITOR')
    expect(launched).toHaveLength(0)
  })

  it('takes the editor from WEAR_EDITOR, VISUAL and EDITOR in that order, and code from PATH last', async () => {
    const run = async (env: NodeJS.ProcessEnv, onPath: () => boolean) => {
      await server.close()
      launched.length = 0
      await start({
        editor: undefined,
        editorHost: {
          env,
          onPath,
          now: () => ++clock * 1000,
          spawn: (command, args) => {
            launched.push({ command, args, options: {} })
            return Object.assign(new EventEmitter(), { unref: () => undefined }) as never
          },
        },
      })
      return post('open', { file: 'app/app.js', line: 4, column: 2 })
    }
    expect((await run({ WEAR_EDITOR: 'zed', VISUAL: 'v', EDITOR: 'e' }, () => true)).status).toBe(
      204,
    )
    expect(launched[0].command).toBe('zed')
    expect(launched[0].args).toEqual([`${fs.realpathSync(dir)}/app/app.js:4:2`])
    await run({ VISUAL: 'subl', EDITOR: 'e' }, () => true)
    expect(launched[0].command).toBe('subl')
    await run({ EDITOR: 'my-editor' }, () => true)
    expect(launched[0]).toMatchObject({
      command: 'my-editor',
      args: [`${fs.realpathSync(dir)}/app/app.js`],
    })
    await run({}, () => true)
    expect(launched[0].command).toBe('code')
    const none = await run({ EDITOR: 'vim' }, () => false)
    expect(none.status).toBe(501)
    expect(none.body).toContain('terminal')
  })

  it('prints a forwarded error with the first frame in the developer source', async () => {
    const helper = await positionOf('"MARK_HELPER"')
    const stack = [
      'TypeError: boom',
      `    at Array.map (<anonymous>)`,
      `    at shout (${bundleUrl()}:${helper.line}:${helper.column})`,
    ].join('\n')
    const res = await post('log', [
      { kind: 'error', text: 'TypeError: boom', stack, build },
      { kind: 'error', text: 'old', stack, build: '999' },
      {
        kind: 'error',
        text: 'no frame',
        stack: 'Error: x\n    at f (http://evil.example/a.js:1:1)',
        build,
      },
      { kind: 'log', text: 'plain', stack, build },
    ])
    expect(res.status).toBe(204)
    const mapped = lines.find(line => line.startsWith('[app:error] TypeError: boom'))
    expect(mapped).toMatch(/^\[app:error\] TypeError: boom \(app\/helper\.js:2:\d+\)$/)
    expect(lines).toContain('[app:error] old')
    expect(lines).toContain('[app:error] no frame')
    expect(lines).toContain('[app] plain')
  })
})

describe('wear dev with a TypeScript entry', () => {
  let dir: string
  let server: DevServer
  let lines: string[]
  let token: string
  let toolsDir: string
  let launched: { command: string; args: string[] }[]
  const entry = (): string => path.join(dir, 'app/app.ts')

  // Interface and annotations above the marker, so a line of the bundle is
  // not a line of the source.
  const source = (word: string, extra = ''): string =>
    [
      'interface Greeting {',
      '  word: string',
      '  count: number',
      '}',
      extra,
      `const greeting: Greeting = { word: '${word}', count: 1 }`,
      'globalThis.flag = greeting.word + ":" + __WEAR_DEV__ + ":MARK_TS"',
      '',
    ].join('\n')

  const bundleUrl = (): string => `http://127.0.0.1:${server.port}/__wear/app.js`
  const post = (route: string, body: unknown) =>
    request(server, `/__wear/${route}?token=${token}`, {
      method: 'POST',
      headers: { Origin: `http://127.0.0.1:${server.port}` },
      body: JSON.stringify(body),
    })

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-ts-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev', typescript: true })
    fs.writeFileSync(entry(), source('one'))
    toolsDir = devtoolsFixture()
    lines = []
    launched = []
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: toolsDir,
      deviceBundle: true,
      editor: 'code',
      editorHost: {
        env: {},
        onPath: () => false,
        now: () => Date.now(),
        spawn: (command: string, args: string[]): ChildProcess => {
          launched.push({ command, args })
          return Object.assign(new EventEmitter(), { unref: () => undefined }) as ChildProcess
        },
      },
      log: line => lines.push(line),
    })
    token = tokenOf((await request(server, '/')).body)
  }, WAIT)

  afterEach(async () => {
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(toolsDir, { recursive: true, force: true })
  })

  it('serves the browser bundle without the types', async () => {
    const app = await request(server, '/__wear/app.js')
    expect(app.status).toBe(200)
    expect(app.body).toContain('"one"')
    expect(app.body).toContain('sourceMappingURL=data:application/json;base64,')
    expect(app.body).not.toMatch(/interface Greeting|: Greeting|word: string/)
  })

  it('keeps a device bundle of the entry, lowered to ES5, that declares its content id', () => {
    const build = server.deviceBundles.current()
    expect(build).toBeDefined()
    expect(build!.code).toContain('"one"')
    expect(build!.code).not.toMatch(/=>|\bconst\b|\blet\b|interface Greeting/)
  })

  it(
    'rebuilds and reloads when the entry changes',
    async () => {
      const events = openEvents(server, token)
      await events.waitFor('build-ok')
      const from = events.messages.length
      fs.writeFileSync(entry(), source('two'))
      await events.waitFor('reload', from)
      expect((await request(server, '/__wear/app.js')).body).toContain('"two"')
      events.close()
    },
    WAIT * 2,
  )

  it(
    'reports a type-position syntax error against app/app.ts and recovers',
    async () => {
      const events = openEvents(server, token)
      await events.waitFor('build-ok')
      let from = events.messages.length
      fs.writeFileSync(entry(), source('one', 'type Broken = ;'))
      const failure = await events.waitFor('build-error', from)
      expect(String(failure.text)).toContain('app/app.ts')
      expect((await request(server, '/__wear/app.js')).body).toContain('"one"')
      from = events.messages.length
      fs.writeFileSync(entry(), source('fixed'))
      await events.waitFor('reload', from)
      expect((await request(server, '/__wear/app.js')).body).toContain('"fixed"')
      events.close()
    },
    WAIT * 2,
  )

  it('maps a position of the browser bundle to the line of app/app.ts', async () => {
    const code = (await request(server, '/__wear/app.js')).body.split('\n')
    const line = code.findIndex(text => text.includes('MARK_TS')) + 1
    const column = code[line - 1].indexOf('MARK_TS') + 1
    expect(line).toBeGreaterThan(0)
    const build = /"buildId":"(\d+)"/.exec((await request(server, '/')).body)?.[1]
    const res = await post('resolve', { build, frames: [{ url: bundleUrl(), line, column }] })
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).frames).toEqual([
      expect.objectContaining({ file: 'app/app.ts', line: 7, inProject: true }),
    ])
  })

  it('opens app/app.ts in the editor and nothing outside the bundle', async () => {
    const opened = await post('open', { file: 'app/app.ts', line: 7, column: 3 })
    expect(opened.status).toBe(204)
    expect(launched).toHaveLength(1)
    expect(launched[0].args).toEqual(['--goto', `${fs.realpathSync(dir)}/app/app.ts:7:3`])
    fs.writeFileSync(path.join(dir, 'app/other.ts'), 'export {}\n')
    expect((await post('open', { file: 'app/other.ts', line: 1 })).status).toBe(404)
  })
})
