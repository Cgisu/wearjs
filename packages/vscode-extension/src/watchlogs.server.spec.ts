import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import { DevOutputParser } from './devserver'
import { httpTransport, WatchLogClient } from './watchlogs'

/*
 * The watch-log client against a real `wear dev --embed` server from the CLI
 * sources, with a scripted device session. The CLI and the helper that stages
 * the preview's sources are loaded by path, so the extension's type check does
 * not compile them.
 */

interface DevServer {
  port: number
  deviceToken: string
  close(): Promise<void>
}
const cliDir = path.resolve(__dirname, '..', '..', 'cli', 'src')
let startDevServer: (dir: string, options: Record<string, unknown>) => Promise<DevServer>
let initProject: (options: Record<string, unknown>) => unknown
let previewEntry: string
beforeAll(async () => {
  ;({ startDevServer } = await import(path.join(cliDir, 'commands', 'dev')))
  ;({ initProject } = await import(path.join(cliDir, 'commands', 'init')))
  const support = path.resolve(__dirname, '..', '..', '..', 'test-support', 'stage-project')
  const { stagePreviewEntry } = (await import(support)) as { stagePreviewEntry(): string }
  previewEntry = stagePreviewEntry()
})

const WAIT = 20000

const deviceRequest = (server: DevServer, route: string, query: string, body: unknown) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: server.port,
        path: `/__wear/device/${route}?token=${server.deviceToken}${query}`,
        method: 'POST',
        agent: false,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
        )
      },
    )
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })

const until = async (check: () => boolean, what: string): Promise<void> => {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > WAIT) throw new Error(`timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

describe('WatchLogClient with the dev server', () => {
  let dir: string
  let server: DevServer | undefined
  let client: WatchLogClient | undefined

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-watchlogs-'))
    initProject({ projectDir: dir, appName: 'Dev', appId: 'com.example.dev' })
  })

  afterEach(async () => {
    client?.stop()
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it(
    'reads the tools line, follows a device session and writes its lines',
    async () => {
      const parser = new DevOutputParser()
      server = await startDevServer(dir, {
        port: 0,
        embed: true,
        previewEntry,
        devtoolsDir: path.join(dir, 'no-devtools'),
        log: (line: string) => void parser.feed(`${line}\n`),
      })
      const tools = parser.tools
      expect(tools).toEqual({ base: `http://127.0.0.1:${server.port}`, token: expect.any(String) })
      if (!tools) return
      const written: string[] = []
      client = new WatchLogClient(tools, httpTransport, {
        write: lines => written.push(...lines),
      })
      client.start()
      const hello = await deviceRequest(server, 'hello', '', {
        clientId: 'c1',
        platform: 'wearos',
        name: 'Scripted watch',
        protocolVersion: 1,
      })
      expect(hello.status).toBe(200)
      const { sessionId } = JSON.parse(hello.body) as { sessionId: string }
      const sent = await deviceRequest(server, 'events', `&session=${sessionId}`, [
        { type: 'hello', at: 1, platform: 'wearos', protocolVersion: 1, schemaVersion: 1 },
        { type: 'log', at: 2, level: 'info', message: 'started' },
        { type: 'log', at: 2, level: 'info', message: 'started' },
        {
          type: 'error',
          at: 3,
          context: 'handler',
          name: 'TypeError',
          message: 'boom',
          stack: 'TypeError: boom\n    at app.js:4 (onTap)',
        },
      ])
      expect(sent.status).toBe(204)
      await until(() => written.length >= 4, 'the lines of the session')
      expect(written.slice(0, 2).map(line => line.replace(/^\S+ /, ''))).toEqual([
        '[Scripted watch] info: started',
        '[Scripted watch] info: started',
      ])
      // No device build ran here, so the frame stays as the engine printed it.
      expect(written.slice(2).map(line => line.replace(/^\S+ /, ''))).toEqual([
        '[Scripted watch] error (handler): TypeError: boom',
        '    at app.js:4 (onTap)',
      ])
    },
    WAIT,
  )
})
