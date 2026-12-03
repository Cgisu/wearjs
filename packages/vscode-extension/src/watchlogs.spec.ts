import * as fs from 'fs'
import * as http from 'http'
import type { AddressInfo } from 'net'
import * as path from 'path'
import {
  cleanText,
  DEVICE_STACK_PATTERNS,
  formatEvent,
  formatTime,
  httpTransport,
  readRevealPolicy,
  routeUrl,
  sessionsOf,
  shouldReveal,
  SseParser,
  stackLinePosition,
  WatchLogClient,
} from './watchlogs'
import type { Timers, Transport } from './watchlogs'

const TOOLS = { base: 'http://127.0.0.1:5798', token: 'ab'.repeat(24) }
const AT = new Date(2026, 11, 3, 9, 5, 7, 42).getTime()

describe('SseParser', () => {
  it('gives the data of each complete event, across chunks and line endings', () => {
    const parser = new SseParser()
    expect(parser.feed(': connected\n\ndata: {"a":')).toEqual([])
    expect(parser.feed('1}\n\nretry: 500\ndata: x\r\ndata: y\r\n\r\n')).toEqual(['{"a":1}', 'x\ny'])
    expect(parser.feed('data:no-space\n\n')).toEqual(['no-space'])
  })
})

describe('sessionsOf', () => {
  it('reads the session list and nothing else', () => {
    expect(
      sessionsOf(
        JSON.stringify({
          type: 'sessions',
          sessions: [
            { id: 's1', name: 'Series 10', platform: 'watchos' },
            { id: 's2', name: '' },
            {},
          ],
        }),
      ),
    ).toEqual([{ id: 's1', name: 'Series 10', platform: 'watchos' }, { id: 's2' }])
    expect(sessionsOf('{"type":"build-ok","id":"2"}')).toBeUndefined()
    expect(sessionsOf('not json')).toBeUndefined()
  })
})

describe('formatting', () => {
  it('writes the time, the device and the level on each line', () => {
    expect(formatTime(AT)).toBe('09:05:07.042')
    expect(
      formatEvent('Series 10', { type: 'log', at: AT, level: 'warn', message: 'low battery' }),
    ).toEqual({ kind: 'log', lines: ['09:05:07.042 [Series 10] warn: low battery'] })
    expect(formatEvent('Pixel', { type: 'log', at: AT, level: 'error', message: 'a\nb' })).toEqual({
      kind: 'error',
      lines: ['09:05:07.042 [Pixel] error: a', '    b'],
    })
  })

  it('removes control characters that would draw in the output', () => {
    expect(cleanText('\u001b[31mred\u001b[0m\ttab\r\nnext\u0007')).toBe('[31mred[0m\ttab\nnext')
  })

  it('writes an error with its stack, mapped where the dev server answered', () => {
    const event = {
      type: 'error',
      at: AT,
      context: 'handler',
      name: 'TypeError',
      message: 'x is not a function',
      stack:
        'TypeError: x is not a function\n    at onTap (app.js:120:5)\n    at map (native)\n    at app.js:300',
    }
    expect(
      formatEvent('Series 10', event, [{ file: 'app/app.js', line: 12, column: 5 }, null]),
    ).toEqual({
      kind: 'error',
      lines: [
        '09:05:07.042 [Series 10] error (handler): TypeError: x is not a function',
        '    at onTap (app/app.js:12:5)',
        '    at map (native)',
        '    at app.js:300',
      ],
    })
  })

  it('leaves other events out', () => {
    expect(formatEvent('d', { type: 'render', at: AT })).toBeUndefined()
    expect(formatEvent('d', { type: 'log', at: AT })).toBeUndefined()
  })

  it('reads QuickJS and Rhino frames with the expressions of the CLI', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '..', '..', 'cli', 'src', 'commands', 'dev-frames.ts'),
      'utf8',
    )
    for (const [name, pattern] of Object.entries(DEVICE_STACK_PATTERNS)) {
      expect(source).toContain(`const ${name} = ${String(pattern)}`)
    }
    expect(stackLinePosition('at onTap (app.js:12:5)')).toEqual({
      file: 'app.js',
      line: 12,
      column: 5,
    })
    expect(stackLinePosition('at app/app.js:12 (onTap)')).toEqual({ file: 'app/app.js', line: 12 })
    expect(stackLinePosition('at map (native)')).toBeUndefined()
  })
})

describe('reveal policy', () => {
  it('reads the setting with onError as the default', () => {
    expect(readRevealPolicy('always')).toBe('always')
    expect(readRevealPolicy('never')).toBe('never')
    expect(readRevealPolicy(undefined)).toBe('onError')
    expect(readRevealPolicy('sometimes')).toBe('onError')
  })

  it('shows the channel once at most, on an error or on any line', () => {
    expect(shouldReveal('onError', 'log', false)).toBe(false)
    expect(shouldReveal('onError', 'error', false)).toBe(true)
    expect(shouldReveal('onError', 'error', true)).toBe(false)
    expect(shouldReveal('always', 'log', false)).toBe(true)
    expect(shouldReveal('never', 'error', false)).toBe(false)
  })
})

/** A transport whose streams the test feeds by URL. */
const fakeTransport = () => {
  const streams: {
    url: string
    feed: (text: string) => void
    end: () => void
    closed: boolean
  }[] = []
  const posts: { url: string; body: unknown }[] = []
  let answer: (body: unknown) => unknown = () => ({ frames: [] })
  const transport: Transport = {
    stream(url, onChunk, onEnd) {
      const entry = { url, feed: onChunk, end: onEnd, closed: false }
      streams.push(entry)
      return {
        close: () => {
          entry.closed = true
        },
      }
    },
    async postJson(url, body) {
      posts.push({ url, body })
      return answer(body)
    },
  }
  return {
    transport,
    streams,
    posts,
    answerWith: (next: (body: unknown) => unknown) => {
      answer = next
    },
  }
}

const manualTimers = () => {
  const pending: (() => void)[] = []
  const timers: Timers = {
    setTimeout: callback => {
      pending.push(callback)
      return pending.length
    },
    clearTimeout: () => undefined,
  }
  return { timers, runAll: () => pending.splice(0).forEach(callback => callback()) }
}

const data = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`

describe('WatchLogClient', () => {
  const setup = () => {
    const fake = fakeTransport()
    const clock = manualTimers()
    const written: { lines: readonly string[]; kind: string }[] = []
    const client = new WatchLogClient(
      TOOLS,
      fake.transport,
      { write: (lines, kind) => written.push({ lines, kind }) },
      clock.timers,
    )
    client.start()
    return { ...fake, ...clock, client, written }
  }

  it('follows each session of the list and writes its log lines', async () => {
    const { streams, client, written } = setup()
    expect(streams[0].url).toBe(
      `http://127.0.0.1:5798/__wear/events?token=${TOOLS.token}&client=observer`,
    )
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's 1', name: 'Series 10' }] }))
    expect(streams[1].url).toBe(routeUrl(TOOLS, '/__wear/sessions/events', 'session=s%201'))
    streams[1].feed(
      data({ type: 'hello', at: AT, platform: 'watchos', bundleId: '0123456789abcdef' }) +
        data({ type: 'render', at: AT }) +
        data({ type: 'log', at: AT + 1, level: 'info', message: 'started' }),
    )
    await client.whenIdle()
    expect(written).toEqual([{ kind: 'log', lines: ['09:05:07.043 [Series 10] info: started'] }])
  })

  it('maps an error through the script of the latest hello, keeping the order of lines', async () => {
    const { streams, posts, answerWith, client, written } = setup()
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's1', name: 'Pixel' }] }))
    answerWith(() => ({ frames: [{ file: 'app/app.js', line: 4, column: 2, inProject: true }] }))
    streams[1].feed(
      data({ type: 'hello', at: AT, platform: 'wearos', bundleId: 'feedfacefeedface' }) +
        data({
          type: 'error',
          at: AT + 1,
          name: 'Error',
          message: 'boom',
          stack: 'Error: boom\n    at onTap (app.js:40:1)',
        }) +
        data({ type: 'log', at: AT + 2, level: 'info', message: 'after' }),
    )
    await client.whenIdle()
    expect(posts).toEqual([
      {
        url: routeUrl(TOOLS, '/__wear/resolve'),
        body: {
          session: 's1',
          script: 'feedfacefeedface',
          frames: [{ file: 'app.js', line: 40, column: 1 }],
        },
      },
    ])
    expect(written.map(entry => entry.lines)).toEqual([
      ['09:05:07.043 [Pixel] error: Error: boom', '    at onTap (app/app.js:4:2)'],
      ['09:05:07.044 [Pixel] info: after'],
    ])
    expect(written[0].kind).toBe('error')
  })

  it('writes the stack unmapped when the dev server does not answer', async () => {
    const { streams, answerWith, client, written } = setup()
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's1' }] }))
    answerWith(() => {
      throw new Error('refused')
    })
    streams[1].feed(
      data({ type: 'error', at: AT, name: 'E', message: 'm', stack: 'E: m\n  at app.js:3' }),
    )
    await client.whenIdle()
    expect(written[0].lines).toEqual(['09:05:07.042 [s1] error: E: m', '    at app.js:3'])
  })

  it('opens an ended session stream again and does not write a line twice', async () => {
    const { streams, runAll, client, written } = setup()
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's1', name: 'W' }] }))
    const first = data({ type: 'log', at: AT, level: 'info', message: 'one' })
    streams[1].feed(first)
    streams[1].end()
    runAll()
    expect(streams[2].url).toBe(streams[1].url)
    // The server replays what it holds, then the stream goes on.
    streams[2].feed(
      data({ type: 'log', at: AT - 5, level: 'info', message: 'older' }) +
        first +
        first +
        data({ type: 'log', at: AT, level: 'info', message: 'two' }),
    )
    await client.whenIdle()
    // The second "one" is new: it came after everything received before.
    expect(written.map(entry => entry.lines[0])).toEqual([
      '09:05:07.042 [W] info: one',
      '09:05:07.042 [W] info: one',
      '09:05:07.042 [W] info: two',
    ])
  })

  it('writes identical lines that arrive in the same millisecond, each of them', async () => {
    const { streams, client, written } = setup()
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's1', name: 'W' }] }))
    const same = data({ type: 'log', at: AT, level: 'info', message: 'tick' })
    streams[1].feed(same + same + same)
    await client.whenIdle()
    expect(written).toHaveLength(3)
  })

  it('writes the script that starts after a hello on the stream opened again', async () => {
    const { streams, runAll, client, written } = setup()
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 's1', name: 'W' }] }))
    streams[1].feed(data({ type: 'log', at: AT, level: 'info', message: 'old script' }))
    streams[1].end()
    runAll()
    streams[2].feed(
      data({ type: 'hello', at: AT + 10, platform: 'watchos' }) +
        data({ type: 'log', at: AT + 11, level: 'info', message: 'new script' }),
    )
    await client.whenIdle()
    expect(written.map(entry => entry.lines[0])).toEqual([
      '09:05:07.042 [W] info: old script',
      '09:05:07.053 [W] info: new script',
    ])
  })

  it('closes the stream of a session that left the list, and everything on stop', () => {
    const { streams, client } = setup()
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 'a' }, { id: 'b' }] }))
    streams[0].feed(data({ type: 'sessions', sessions: [{ id: 'b' }] }))
    expect(streams.map(stream => stream.closed)).toEqual([false, true, false])
    client.stop()
    expect(streams.every(stream => stream.closed)).toBe(true)
  })
})

describe('httpTransport', () => {
  it('reads a stream and posts JSON with the Origin of the server', async () => {
    const received: { origin?: string; body: string }[] = []
    const server = http.createServer((req, res) => {
      if (req.method === 'POST') {
        const chunks: Buffer[] = []
        req.on('data', chunk => chunks.push(chunk))
        req.on('end', () => {
          received.push({ origin: req.headers.origin, body: Buffer.concat(chunks).toString() })
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end('{"frames":[]}')
        })
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end('data: {"type":"sessions","sessions":[]}\n\n')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      const text = await new Promise<string>(resolve => {
        let all = ''
        httpTransport.stream(
          `${base}/s`,
          chunk => {
            all += chunk
          },
          () => resolve(all),
        )
      })
      expect(text).toContain('"sessions"')
      expect(await httpTransport.postJson(`${base}/r`, { a: 1 })).toEqual({ frames: [] })
      expect(received).toEqual([{ origin: base, body: '{"a":1}' }])
    } finally {
      server.close()
    }
  })
})
