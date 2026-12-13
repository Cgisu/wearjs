// The tools' side of a device session, without a browser: what the inspector of
// the `wear dev` page does when a device is its target. It reads the page's
// token from the page, follows a session's events, and sends it commands.
import http from 'node:http'
import { TextDecoder } from 'node:util'
import { waitFor } from './env.mjs'

/**
 * Post JSON on a connection of its own. `fetch` keeps connections and uses them
 * again; a check that blocks in `adb` for some seconds misses that the server
 * closed an idle one, and the next request on it fails with ECONNRESET.
 */
const post = (url, value, headers) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: 'POST',
        agent: false,
        headers: { 'Content-Type': 'application/json', ...headers },
      },
      response => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', chunk => (text += chunk))
        response.on('end', () => resolve({ status: response.statusCode, text }))
        response.on('error', reject)
      },
    )
    request.on('error', reject)
    request.end(JSON.stringify(value))
  })

/** Read server-sent events from `url` until `stop`; each `data:` line is one JSON value. */
async function follow(url, onEvent, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`)
  const reading = (async () => {
    const decoder = new TextDecoder()
    let text = ''
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true })
      const lines = text.split('\n')
      text = lines.pop()
      for (const line of lines) {
        if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice('data: '.length)))
      }
    }
  })()
  // The stream ends with an abort, or when the app starts again.
  reading.catch(() => {})
}

/**
 * Open the session of the one device that is connected to `dev`, a `wear dev`
 * that `startDevTarget` started. `events` holds what the app sent, in order; `send` queues a
 * command, as the inspector does. The functions that wait for an event take
 * `from`, the length of `events` before the act that causes it.
 */
export async function openDeviceSession(dev, { timeout = 60_000 } = {}) {
  const address = await dev.waitForOutput('wear dev: (http://\\S+)', 'the address of the server')
  const { origin } = new URL(address[1])
  const page = await (await fetch(`${origin}/`)).text()
  const token = /events\?token=([0-9a-f]+)/.exec(page)?.[1]
  if (!token) throw new Error('no token in the page of wear dev')
  const stop = new AbortController()
  let sessions = []
  await follow(
    `${origin}/__wear/events?token=${token}`,
    event => {
      if (event.type === 'sessions') sessions = event.sessions
    },
    stop.signal,
  )
  const session = await waitFor(
    () => sessions.find(item => item.status === 'connected'),
    'a connected device session',
    { timeout },
  )
  const query = `token=${token}&session=${encodeURIComponent(session.id)}`
  const events = []
  await follow(
    `${origin}/__wear/sessions/events?${query}`,
    event => events.push(event),
    stop.signal,
  )
  const send = async command => {
    const { status, text } = await post(`${origin}/__wear/sessions/commands?${query}`, command, {
      Origin: origin,
    })
    if (status !== 204) {
      throw new Error(`${command.type ?? command.channel} was not queued: ${status} ${text}`)
    }
  }
  /** The first event after position `from` that `matches` accepts. */
  const waitForEvent = (matches, description, { from = 0, timeout: limit = 20_000 } = {}) =>
    waitFor(() => events.slice(from).find(matches), description, { timeout: limit })
  /** Send a command about answers; resolves with the `pluginAnswers` event the app replies with. */
  const sendAnswers = async command => {
    const from = events.length
    await send(command)
    return waitForEvent(
      event => event.type === 'pluginAnswers' && event.used === undefined,
      `the app's reply to ${command.type}`,
      { from },
    )
  }
  return {
    platform: session.platform,
    events,
    send,
    waitForEvent,
    sendAnswers,
    /** Have the app answer calls of a plugin method; throws when the app refuses the answer. */
    async setAnswer(rule) {
      const reply = await sendAnswers({ type: 'setPluginAnswer', ...rule })
      if (reply.refused !== undefined) throw new Error(`refused: ${reply.refused}`)
    },
    /** The event of the response that a bridge call of `plugin.method` got. */
    responseOf: (plugin, method, from) =>
      waitForEvent(
        event =>
          event.type === 'bridge' &&
          event.phase === 'response' &&
          event.plugin === plugin &&
          event.method === method,
        `the response of ${plugin}.${method}`,
        { from },
      ),
    /** The event a `fetch` of `url` ended with: its status, or why it failed. */
    settledRequest: (url, from) =>
      waitForEvent(
        event => event.type === 'request' && event.phase === 'response' && event.url === url,
        `the request event of ${url}`,
        { from },
      ),
    close: () => stop.abort(),
  }
}
