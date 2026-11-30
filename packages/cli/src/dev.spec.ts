import * as fs from 'fs'
import * as http from 'http'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'

const PREVIEW_ENTRY = path.resolve(__dirname, '../../preview/src/index.ts')
const WAIT = 15000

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
  const appFile = (): string => path.join(dir, 'app/app.js')

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
    fs.writeFileSync(appFile(), "globalThis.flag = 'one:' + __WEAR_DEV__\n")
    lines = []
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      log: line => lines.push(line),
    })
    token = tokenOf((await request(server, '/')).body)
  }, WAIT)

  afterEach(async () => {
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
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
    for (const target of ['/', '/__wear/app.js', `/__wear/events?token=${token}`]) {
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
      for (const target of ['/', '/__wear/app.js', '/__wear/client.js']) {
        const res = await request(server, target, { headers: { 'Sec-Fetch-Site': site } })
        expect(res.status).toBe(403)
      }
    }
    for (const site of ['same-origin', 'none']) {
      const res = await request(server, '/__wear/app.js', { headers: { 'Sec-Fetch-Site': site } })
      expect(res.status).toBe(200)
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

  it('frees the port on close, ending open event streams', async () => {
    const dir = project()
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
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
      log: () => undefined,
    })
    await expect(
      startDevServer(dir, { port: first.port, previewEntry: PREVIEW_ENTRY, log: () => undefined }),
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
      log: line => lines.push(line),
    })
    const app = await request(server, '/__wear/app.js')
    expect(app.body).toContain('showBuildError')
    expect(lines.some(line => line.startsWith('build failed'))).toBe(true)
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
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
