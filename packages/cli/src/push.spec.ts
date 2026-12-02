import * as crypto from 'crypto'
import { EventEmitter } from 'events'
import * as fs from 'fs'
import type * as http2 from 'http2'
import * as os from 'os'
import * as path from 'path'
import {
  buildPayload,
  createJwt,
  describeFailure,
  findProject,
  runPush,
  type PushDeps,
} from './commands/push'

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const TOPIC = 'com.example.app.watchkitapp'
const TOKEN = 'ab12cd34'

const temps: string[] = []
const tmp = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-push-spec-')))
  temps.push(dir)
  return dir
}
afterAll(() => temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true })))

interface Seen {
  authority: string
  headers: Record<string, string>
  body: string
}
type Answer = { status: number; reason?: string }

/** A fake http2 session that answers each request from a queue. */
const fakeConnect =
  (answers: Answer[], seen: Seen[]): PushDeps['connect'] =>
  authority => {
    const session = new EventEmitter() as EventEmitter & {
      request: (h: Record<string, string>) => unknown
      close: () => void
      destroy: () => void
    }
    session.close = () => undefined
    session.destroy = () => undefined
    session.request = headers => {
      const stream = new EventEmitter() as EventEmitter & {
        setEncoding: () => void
        end: (body: string) => void
      }
      stream.setEncoding = () => undefined
      stream.end = body => {
        seen.push({ authority, headers, body })
        const answer = answers.shift() as Answer
        setImmediate(() => {
          stream.emit('response', { ':status': answer.status })
          if (answer.reason) stream.emit('data', JSON.stringify({ reason: answer.reason }))
          stream.emit('end')
        })
      }
      return stream
    }
    return session as unknown as http2.ClientHttp2Session
  }

interface Setup {
  project: string
  home: string
  deps: PushDeps
  seen: Seen[]
  captured: string[][]
}

const WATCH_LIST = JSON.stringify({
  result: {
    devices: [
      {
        identifier: 'WATCH-ID',
        connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
        deviceProperties: { name: 'My Watch', developerModeStatus: 'enabled' },
        hardwareProperties: { platform: 'watchOS', reality: 'physical', udid: 'U' },
      },
    ],
  },
})

function setup(
  answers: Answer[] = [{ status: 200 }],
  watchToken?: { token: string; environment: string },
  config: Record<string, unknown> = {},
): Setup {
  const project = tmp()
  const home = tmp()
  fs.writeFileSync(
    path.join(project, 'wear.config.json'),
    JSON.stringify({
      appId: 'com.example.app',
      appName: 'App',
      appDir: 'app',
      watchos: { teamId: 'ABCDE12345' },
      push: { apnsKeyId: 'KEY1234567' },
      ...config,
    }),
  )
  fs.mkdirSync(path.join(home, '.wearjs'))
  fs.writeFileSync(path.join(home, '.wearjs', 'AuthKey_KEY1234567.p8'), pem)
  const seen: Seen[] = []
  const captured: string[][] = []
  const deps: PushDeps = {
    connect: fakeConnect(answers, seen),
    capture: async (_command, args) => {
      captured.push(args)
      if (args[1] === 'list') return { code: 0, stdout: WATCH_LIST }
      const destination = args[args.indexOf('--destination') + 1]
      if (!watchToken) return { code: 1, stdout: '' }
      fs.writeFileSync(
        destination,
        JSON.stringify({ ...watchToken, topic: TOPIC, updated: '2026-01-01T00:00:00Z' }),
      )
      return { code: 0, stdout: '' }
    },
    home,
    env: {},
    cwd: project,
    now: () => 1_700_000_000_000,
    timeoutMs: 2000,
    retryDelayMs: 0,
  }
  return { project, home, deps, seen, captured }
}

const cachePath = (home: string): string => path.join(home, '.wearjs', 'push-tokens.json')
const writeCache = (home: string, token: string): void =>
  fs.writeFileSync(
    cachePath(home),
    JSON.stringify({ [TOPIC]: { development: { token, updated: 'x' } } }),
  )

describe('createJwt', () => {
  it('signs ES256 with the key id and team claims', () => {
    const jwt = createJwt(pem, 'KEY1234567', 'ABCDE12345', 1_700_000_000_999)
    const [h, c, s] = jwt.split('.')
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      alg: 'ES256',
      kid: 'KEY1234567',
    })
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toEqual({
      iss: 'ABCDE12345',
      iat: 1_700_000_000,
    })
    const signature = Buffer.from(s, 'base64url')
    expect(signature).toHaveLength(64)
    expect(
      crypto.verify(
        'sha256',
        Buffer.from(`${h}.${c}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        signature,
      ),
    ).toBe(true)
  })
})

describe('buildPayload', () => {
  const base = { title: 'T', body: 'B', id: 'a', data: { n: 1 } }
  it.each([
    ['low', 'passive', false],
    ['default', 'active', true],
    ['high', 'time-sensitive', true],
  ] as const)('shapes the %s priority', (priority, level, sound) => {
    const payload = JSON.parse(buildPayload({ ...base, priority }))
    expect(payload.aps.alert).toEqual({ title: 'T', body: 'B' })
    expect(payload.aps['interruption-level']).toBe(level)
    expect(payload.aps.sound).toBe(sound ? 'default' : undefined)
    expect(JSON.parse(payload.wearjs)).toEqual({ id: 'a', priority, data: { n: 1 } })
  })

  it('omits the body when there is none', () => {
    const payload = JSON.parse(buildPayload({ title: 'T', id: 'a', priority: 'default' }))
    expect(payload.aps.alert).toEqual({ title: 'T' })
  })

  it('rejects more than 4096 bytes and names the size', () => {
    expect(() =>
      buildPayload({ title: 'T', body: 'é'.repeat(2100), id: 'a', priority: 'default' }),
    ).toThrow(/\d+ bytes.*4096/)
  })
})

describe('describeFailure', () => {
  it('names the environment and --production for BadDeviceToken', () => {
    expect(
      describeFailure({ status: 400, reason: 'BadDeviceToken' }, 'development', TOPIC),
    ).toMatch(/environment.*--production/s)
  })
  it.each([
    ['DeviceTokenNotForTopic', /bundle id/],
    ['TopicDisallowed', /APNs service/],
    ['ExpiredProviderToken', /key id.*teamId/s],
    ['InvalidProviderToken', /key file/],
    ['BadEnvironmentKeyIdInToken', /Sandbox and Production/],
    ['Unregistered', /register again/],
    ['ExpiredToken', /register again/],
    ['PayloadTooLarge', /4096/],
    ['TooManyRequests', /rate limiting/],
  ])('maps %s', (reason, pattern) => {
    expect(describeFailure({ status: 400, reason }, 'development', TOPIC)).toMatch(pattern)
  })
  it('falls back to status and reason', () => {
    expect(
      describeFailure({ status: 500, reason: 'InternalServerError' }, 'development', TOPIC),
    ).toBe('APNs answered 500 InternalServerError.')
  })
})

describe('findProject', () => {
  it('prefers --project, then WEAR_PROJECT, then searches upward', () => {
    const project = setup().project
    const nested = path.join(project, 'a', 'b')
    fs.mkdirSync(nested, { recursive: true })
    expect(findProject('/x/y', { WEAR_PROJECT: '/z' }, nested)).toBe('/x/y')
    expect(findProject(undefined, { WEAR_PROJECT: '/z' }, nested)).toBe('/z')
    expect(findProject(undefined, {}, nested)).toBe(project)
    expect(() => findProject(undefined, {}, tmp())).toThrow(/wear\.config\.json/)
  })
})

describe('runPush', () => {
  it('sends with --token and builds the request', async () => {
    const { deps, seen, home } = setup()
    const lines = await runPush({ title: 'Hi', token: 'AB12', id: 'x1' }, deps)
    expect(lines).toEqual([`push sent to ${TOPIC} (sandbox)`])
    expect(seen).toHaveLength(1)
    expect(seen[0].authority).toBe('https://api.sandbox.push.apple.com')
    expect(seen[0].headers[':path']).toBe('/3/device/ab12')
    expect(seen[0].headers['apns-topic']).toBe(TOPIC)
    expect(seen[0].headers['apns-push-type']).toBe('alert')
    expect(seen[0].headers['apns-priority']).toBe('10')
    expect(seen[0].headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    expect(fs.existsSync(cachePath(home))).toBe(false)
  })

  it('uses the production host with --production', async () => {
    const { deps, seen } = setup()
    const lines = await runPush({ title: 'Hi', token: TOKEN, production: true }, deps)
    expect(seen[0].authority).toBe('https://api.push.apple.com')
    expect(lines[0]).toContain('(production)')
  })

  it('prefers the cache over the watch and the flag over the cache', async () => {
    const { deps, seen, home, captured } = setup([{ status: 200 }, { status: 200 }], {
      token: 'ee',
      environment: 'development',
    })
    writeCache(home, 'cc11')
    await runPush({ title: 'Hi' }, deps)
    expect(seen[0].headers[':path']).toBe('/3/device/cc11')
    await runPush({ title: 'Hi', token: 'dd22' }, deps)
    expect(seen[1].headers[':path']).toBe('/3/device/dd22')
    expect(captured).toHaveLength(0)
  })

  it('reads from the watch, caches with mode 600, and sends', async () => {
    const { deps, seen, home, captured } = setup([{ status: 200 }], {
      token: 'AA11',
      environment: 'development',
    })
    await runPush({ title: 'Hi' }, deps)
    expect(seen[0].headers[':path']).toBe('/3/device/aa11')
    const copy = captured[1]
    expect(copy.slice(0, 4)).toEqual(['devicectl', 'device', 'copy', 'from'])
    expect(copy).toContain('WATCH-ID')
    expect(copy).toContain(TOPIC)
    expect(copy).toContain('Library/Application Support/wearjs/push-token.json')
    const cached = JSON.parse(fs.readFileSync(cachePath(home), 'utf8'))
    expect(cached[TOPIC].development.token).toBe('aa11')
    expect(fs.statSync(cachePath(home)).mode & 0o777).toBe(0o600)
  })

  it('retries once from the watch after BadDeviceToken from a cached token', async () => {
    const { deps, seen, home } = setup(
      [{ status: 400, reason: 'BadDeviceToken' }, { status: 200 }],
      { token: 'ff99', environment: 'development' },
    )
    writeCache(home, '0d01')
    await runPush({ title: 'Hi' }, deps)
    expect(seen.map(s => s.headers[':path'])).toEqual(['/3/device/0d01', '/3/device/ff99'])
    expect(JSON.parse(fs.readFileSync(cachePath(home), 'utf8'))[TOPIC].development.token).toBe(
      'ff99',
    )
  })

  it('does not retry a flag token and reports the failure', async () => {
    const { deps, seen } = setup([{ status: 400, reason: 'BadDeviceToken' }])
    await expect(runPush({ title: 'Hi', token: TOKEN }, deps)).rejects.toThrow(/--production/)
    expect(seen).toHaveLength(1)
  })

  it('says how to get a token when none can be found', async () => {
    const { deps } = setup()
    await expect(runPush({ title: 'Hi' }, deps)).rejects.toThrow(/Open the app once.*--token/s)
  })

  it('tries the copy off the watch three times, quietly, before giving up', async () => {
    const { deps, captured } = setup()
    const quiet: (boolean | undefined)[] = []
    const capture = deps.capture
    deps.capture = async (command, args, options) => {
      if (args[2] === 'copy') quiet.push(options?.quiet)
      return capture(command, args, options)
    }
    await expect(runPush({ title: 'Hi' }, deps)).rejects.toThrow('Could not read the push token')
    expect(captured.filter(args => args[2] === 'copy')).toHaveLength(3)
    expect(quiet).toEqual([true, true, true])
  })

  it('keeps the time the watch wrote when it is epoch milliseconds', async () => {
    const { deps, home } = setup([{ status: 200 }], { token: 'ab', environment: 'development' })
    const capture = deps.capture
    deps.capture = async (command, args, options) => {
      const result = await capture(command, args, options)
      if (args[2] === 'copy') {
        const destination = args[args.indexOf('--destination') + 1]
        const info = JSON.parse(fs.readFileSync(destination, 'utf8'))
        fs.writeFileSync(destination, JSON.stringify({ ...info, updated: 1_796_200_000_000 }))
      }
      return result
    }
    await runPush({ title: 'Hi' }, deps)
    const cached = JSON.parse(fs.readFileSync(cachePath(home), 'utf8'))
    expect(cached[TOPIC].development.updated).toBe(new Date(1_796_200_000_000).toISOString())
  })

  it('refuses a key file inside the project', async () => {
    const { deps, project } = setup()
    const inside = path.join(project, 'AuthKey_KEY1234567.p8')
    fs.writeFileSync(inside, pem)
    deps.env = { WEAR_APNS_KEY_PATH: inside }
    const error = await runPush({ title: 'Hi', token: TOKEN }, deps).catch((e: Error) => e)
    expect((error as Error).message).toMatch(/inside the project/)
    expect((error as Error).message).not.toContain('PRIVATE KEY')
  })

  it('takes the key id and path from the environment and expands ~', async () => {
    const { deps, seen, home } = setup([{ status: 200 }], undefined, { push: {} })
    fs.copyFileSync(
      path.join(home, '.wearjs', 'AuthKey_KEY1234567.p8'),
      path.join(home, 'other.p8'),
    )
    deps.env = { WEAR_APNS_KEY_ID: 'ENVKEY1234', WEAR_APNS_KEY_PATH: '~/other.p8' }
    await runPush({ title: 'Hi', token: TOKEN }, deps)
    const jwt = seen[0].headers.authorization.slice('bearer '.length)
    expect(JSON.parse(Buffer.from(jwt.split('.')[0], 'base64url').toString()).kid).toBe(
      'ENVKEY1234',
    )
  })

  it('needs watchos.teamId', async () => {
    const { deps } = setup([], undefined, { watchos: {} })
    await expect(runPush({ title: 'Hi', token: TOKEN }, deps)).rejects.toThrow(/teamId/)
  })

  it('rejects a bad id, priority and data before sending', async () => {
    const { deps, seen } = setup()
    await expect(runPush({ title: 'a', token: TOKEN, id: 'a b' }, deps)).rejects.toThrow(/--id/)
    await expect(runPush({ title: 'a', token: TOKEN, priority: 'x' }, deps)).rejects.toThrow(
      /--priority/,
    )
    await expect(runPush({ title: 'a', token: TOKEN, data: '[1]' }, deps)).rejects.toThrow(/--data/)
    await expect(runPush({ title: 'a', token: TOKEN, data: '{' }, deps)).rejects.toThrow(/--data/)
    expect(seen).toHaveLength(0)
  })

  it('prints the request on a dry run, redacted, without reading the key', async () => {
    const { deps, seen, home } = setup()
    fs.rmSync(path.join(home, '.wearjs', 'AuthKey_KEY1234567.p8'))
    const lines = await runPush({ title: 'Hi', token: TOKEN, dryRun: true, priority: 'low' }, deps)
    const text = lines.join('\n')
    expect(lines[0]).toBe(`POST https://api.sandbox.push.apple.com/3/device/${TOKEN}`)
    expect(text).toContain('authorization: bearer <redacted>')
    expect(text).toContain(`apns-topic: ${TOPIC}`)
    expect(text).toContain('apns-priority: 5')
    expect(text).toContain('"title":"Hi"')
    expect(seen).toHaveLength(0)
  })
})
