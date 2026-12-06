import * as http from 'http'
import type { AddressInfo } from 'net'
import { WEAR_VERSIONS } from '@wearjs/core'
import { openReplayLink } from './replay-link'

/** A stand-in for the device routes of `wear dev`: it keeps what it is sent. */
const serve = async (
  respond: (path: string, body: string) => { status: number; body?: unknown },
): Promise<{
  base: string
  requests: { path: string; body: string }[]
  close(): Promise<void>
}> => {
  const requests: { path: string; body: string }[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk as Buffer))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      requests.push({ path: req.url ?? '', body })
      const answer = respond(req.url ?? '', body)
      res.writeHead(answer.status, { 'content-type': 'application/json' })
      res.end(answer.body === undefined ? '' : JSON.stringify(answer.body))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

describe('the session of a replay', () => {
  it('says hello as a replay, then hands the batches to the server in order', async () => {
    const server = await serve(path =>
      path.startsWith('/__wear/device/hello')
        ? { status: 200, body: { sessionId: 'sess1', pollMs: 1 } }
        : { status: 204 },
    )
    try {
      const link = await openReplayLink({
        base: server.base,
        token: 'tok',
        name: '2026-12-04-0905-watch',
        platform: 'wearos',
        appId: 'com.example.app',
      })
      const batches = ['[{"type":"hello"}]', '[{"type":"render"}]', '[{"type":"log"}]']
      for (const batch of batches) link.post(batch)
      await link.close()
      const [hello, ...posted] = server.requests
      expect(hello.path).toBe('/__wear/device/hello?token=tok')
      expect(JSON.parse(hello.body)).toEqual({
        clientId: 'replay-2026-12-04-0905-watch',
        platform: 'wearos',
        appId: 'com.example.app',
        name: 'replay of 2026-12-04-0905-watch',
        protocolVersion: WEAR_VERSIONS.devtools,
        replay: true,
      })
      expect(posted.map(request => request.path)).toEqual(
        batches.map(() => '/__wear/device/events?token=tok&session=sess1'),
      )
      expect(posted.map(request => request.body)).toEqual(batches)
      // Closing again waits for nothing and does not fail.
      await link.close()
    } finally {
      await server.close()
    }
  })

  it('names the line to read when the server refuses the hello', async () => {
    const server = await serve(() => ({ status: 403, body: { error: 'forbidden' } }))
    try {
      await expect(
        openReplayLink({ base: server.base, token: 'wrong', name: 'a', platform: 'watchos' }),
      ).rejects.toThrow(
        `The dev server at ${server.base} refused the replay's session (HTTP 403). The address and the token are on the "device:" line of "wear dev --devices".`,
      )
    } finally {
      await server.close()
    }
  })
})
