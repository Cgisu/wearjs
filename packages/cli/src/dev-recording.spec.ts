import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import { RECORDINGS_DIR } from './commands/dev-record'
import { initProject } from './commands/init'

// The page's Record, Stop and Replay: the route, the state it sends, the build
// it delivers and the process it starts. The preview page is built from the
// sources, and the replay is a script that prints what the real one prints.
const PREVIEW_ENTRY = stagePreviewEntry()
const SHELL = 'a1b2c3d4e5f60718'

const until = async (condition: () => boolean, what: string, ms = 15000): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (condition()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${what}`)
}

interface Answer {
  status: number
  body: string
}

const request = (
  port: number,
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method: init.method ?? 'GET',
        agent: false,
        headers: init.headers,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk as Buffer))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        )
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })

describe('the page controls of a recording', () => {
  let dir: string
  let server: DevServer
  let lines: string[]
  let messages: Record<string, unknown>[]
  let events: http.ClientRequest
  let config: { session: { eventsUrl: string; recordingUrl?: string } }
  const NAME = '2026-12-04-0905-apple-watch'

  const post = (action: unknown, headers: Record<string, string> = {}): Promise<Answer> => {
    const url = config.session.recordingUrl!
    return request(server.port, url, {
      method: 'POST',
      headers: { origin: `http://127.0.0.1:${server.port}`, ...headers },
      body: JSON.stringify(action),
    })
  }
  const recordings = (): Record<string, unknown>[] =>
    messages
      .filter(message => message.type === 'recordings')
      .map(message => message.state as Record<string, unknown>)

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-recording-page-'))
    initProject({ projectDir: dir, appName: 'Recorded', appId: 'com.example.recorded' })
    // An app that needs no package.
    fs.writeFileSync(path.join(dir, 'app/app.js'), "globalThis.said = 'hello'\n")
    // A recording of the project, as the dev server wrote it earlier.
    const folder = path.join(dir, RECORDINGS_DIR, NAME)
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(
      path.join(folder, 'header.json'),
      JSON.stringify({ format: 1, platform: 'watchos', device: 'Apple Watch' }),
    )
    fs.writeFileSync(path.join(folder, 'records.jsonl'), '{"n":0}\n{"n":1}\n')
    // The replay: prints its arguments and the token it was given, as lines the real one prints.
    const replay = path.join(dir, 'replay.js')
    fs.writeFileSync(
      replay,
      [
        'const args = process.argv.slice(2)',
        "console.log('args ' + args.join(' '))",
        "console.log('token ' + (process.env.WEAR_DEVICE_TOKEN || ''))",
        "if (args.includes('--inspect=0')) console.log('Waiting for a debugger on ws://127.0.0.1:9229/abc')",
        "if (args[1] === 'broken') { console.log('the replay cannot run'); process.exit(2) }",
        "setTimeout(() => { console.log('no difference in 2 entries.'); process.exit(0) }, args.includes('--inspect=0') ? 400 : 20)",
      ].join('\n'),
    )
    lines = []
    server = await startDevServer(dir, {
      port: 0,
      devices: true,
      previewEntry: PREVIEW_ENTRY,
      log: line => lines.push(line),
      recordStopGraceMs: 50,
      shellFingerprint: () => SHELL,
      replayCommand: [process.execPath, replay],
    })
    const page = await request(server.port, '/')
    config = JSON.parse(/id="wear-config">([^<]*)</.exec(page.body)![1])
    messages = []
    events = http.get(
      { host: '127.0.0.1', port: server.port, path: config.session.eventsUrl, agent: false },
      res => {
        res.setEncoding('utf8')
        let pending = ''
        res.on('data', (chunk: string) => {
          pending += chunk
          for (;;) {
            const end = pending.indexOf('\n\n')
            if (end < 0) break
            const frame = pending.slice(0, end)
            pending = pending.slice(end + 2)
            if (frame.startsWith('data: ')) {
              messages.push(JSON.parse(frame.slice(6)) as Record<string, unknown>)
            }
          }
        })
      },
    )
  }, 60000)

  afterAll(async () => {
    events.destroy()
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('tells the page what it records and lists the recordings, from the start', async () => {
    expect(config.session.recordingUrl).toMatch(/^\/__wear\/recording\?token=[0-9a-f]+$/)
    await until(() => recordings().length > 0, 'the first state')
    expect(recordings()[0]).toMatchObject({
      on: false,
      active: [],
      list: [{ name: NAME, platform: 'watchos', device: 'Apple Watch', entries: 2, events: false }],
    })
    expect(String(recordings()[0].statement)).toContain("the app's state and screens are left out")
  })

  it('refuses a request without the token, the origin, or a known action', async () => {
    const url = config.session.recordingUrl!
    const noToken = await request(server.port, url.replace(/token=.*/, 'token=nope'), {
      method: 'POST',
      headers: { origin: `http://127.0.0.1:${server.port}` },
      body: '{"action":"start"}',
    })
    expect(noToken.status).toBe(403)
    const noOrigin = await request(server.port, url, { method: 'POST', body: '{"action":"start"}' })
    expect(noOrigin.status).toBe(403)
    expect((await post({ action: 'dance' })).status).toBe(400)
    expect((await post({ action: 'replay' })).status).toBe(400)
    expect((await post({ action: 'replay', name: '../x' })).status).toBe(404)
    expect(server.deviceBundles.current()?.recording).toBeUndefined()
  })

  it('Record builds the recording form and reloads a device, and Stop the plain build', async () => {
    const hello = await request(server.port, `/__wear/device/hello?token=${server.deviceToken}`, {
      method: 'POST',
      body: JSON.stringify({
        clientId: 'w1',
        platform: 'watchos',
        protocolVersion: 1,
        name: 'Watch',
        shell: SHELL,
      }),
    })
    const { sessionId } = JSON.parse(hello.body) as { sessionId: string }
    // The session of a replay is no device: it is listed as one and gets no reload.
    const replayHello = await request(
      server.port,
      `/__wear/device/hello?token=${server.deviceToken}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientId: 'r1',
          platform: 'watchos',
          protocolVersion: 1,
          name: 'replay of x',
          replay: true,
        }),
      },
    )
    const replayId = (JSON.parse(replayHello.body) as { sessionId: string }).sessionId
    expect(server.sessions.get(replayId)).toMatchObject({ replay: true })
    expect(server.sessions.get(sessionId)).not.toHaveProperty('replay')

    expect((await post({ action: 'start' })).status).toBe(204)
    expect(server.deviceBundles.current()?.recording).toBe(true)
    await until(() => recordings().some(state => state.on === true), 'the state with recording on')
    expect(lines.join('\n')).toContain('recording each script start of a device session')
    const queued = await server.sessions.takeCommands(sessionId, 0)
    expect(queued).toEqual([
      expect.objectContaining({ channel: 'reload', bundle: server.deviceBundles.current()!.id }),
    ])
    expect(await server.sessions.takeCommands(replayId, 0)).toEqual([])

    // Asking again changes nothing.
    const build = server.deviceBundles.current()!.id
    expect((await post({ action: 'start' })).status).toBe(204)
    expect(server.deviceBundles.current()!.id).toBe(build)

    const seen = recordings().length
    expect((await post({ action: 'stop' })).status).toBe(204)
    expect(server.deviceBundles.current()?.recording).toBeUndefined()
    await until(
      () =>
        recordings()
          .slice(seen)
          .some(state => state.on === false),
      'the state off',
    )
    expect(await server.sessions.takeCommands(sessionId, 0)).toEqual([
      expect.objectContaining({ channel: 'reload', bundle: server.deviceBundles.current()!.id }),
    ])
  }, 60000)

  it('Replay runs the recording as a process with the address and the token, and says how it ended', async () => {
    expect((await post({ action: 'replay', name: NAME })).status).toBe(204)
    await until(
      () => recordings().some(state => (state.replay as { state?: string })?.state === 'done'),
      'the replay to end',
    )
    // The state that first says done already carries the report's line.
    const done = recordings().find(
      state => (state.replay as { state?: string })?.state === 'done',
    )!.replay
    expect(done).toEqual({ name: NAME, state: 'done', text: 'no difference in 2 entries.' })
    const output = lines.join('\n')
    expect(output).toContain(`[replay] args replay ${NAME} --to http://127.0.0.1:${server.port}`)
    expect(output).not.toContain('--inspect')
    // The token goes in the environment, never in the arguments.
    expect(output).toContain(`[replay] token ${server.deviceToken}`)
    expect(output).not.toMatch(/\[replay\] args .*--token/)
  })

  it('Replay with the debugger waits on the inspector, shows its address, and runs one replay at a time', async () => {
    expect((await post({ action: 'replay', name: NAME, debug: true })).status).toBe(204)
    await until(
      () =>
        recordings().some(
          state =>
            (state.replay as { inspector?: string })?.inspector === 'ws://127.0.0.1:9229/abc',
        ),
      'the debugger address',
    )
    const second = await post({ action: 'replay', name: NAME })
    expect(second.status).toBe(409)
    expect(second.body).toContain(`The replay of ${NAME} is still running.`)
    expect(lines.join('\n')).toContain('--inspect=0 --break error')
    await until(
      () => (recordings()[recordings().length - 1].replay as { state: string }).state === 'done',
      'the replay to end',
    )
    expect(recordings()[recordings().length - 1].replay).not.toHaveProperty('inspector')
  })

  it('reports a replay that ended without its report as failed', async () => {
    const broken = path.join(dir, RECORDINGS_DIR, 'broken')
    fs.mkdirSync(broken)
    fs.writeFileSync(path.join(broken, 'header.json'), '{}')
    expect((await post({ action: 'replay', name: 'broken' })).status).toBe(204)
    await until(
      () => (recordings()[recordings().length - 1].replay as { state: string }).state === 'failed',
      'the failure',
    )
    expect(recordings()[recordings().length - 1].replay).toEqual({
      name: 'broken',
      state: 'failed',
      text: 'the replay ended with status 2: the replay cannot run',
    })
  })
})

describe('the recording controls without the device bundle', () => {
  it('has no route and offers the page none', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-recording-none-'))
    initProject({ projectDir: dir, appName: 'Plain', appId: 'com.example.plain' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), "globalThis.said = 'hello'\n")
    const server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      log: () => {},
    })
    try {
      const page = await request(server.port, '/')
      const config = JSON.parse(/id="wear-config">([^<]*)</.exec(page.body)![1])
      expect(config.session).not.toHaveProperty('recordingUrl')
      const token = /token=([0-9a-f]+)/.exec(config.session.eventsUrl)![1]
      const answer = await request(server.port, `/__wear/recording?token=${token}`, {
        method: 'POST',
        headers: { origin: `http://127.0.0.1:${server.port}` },
        body: '{"action":"start"}',
      })
      expect(answer.status).toBe(404)
      expect(answer.body).toContain('Recording needs the device bundle')
    } finally {
      await server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 60000)
})
