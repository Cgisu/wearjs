// A scripted device: speaks the session protocol that `wear dev --devices`
// exposes, the way a development build of the app does. It says hello, posts a
// render, long-polls for commands and records each one.
import { waitFor } from './env.mjs'

/** A small valid render payload with a heading, a metric and a button. */
export const devicePayload = {
  version: 1,
  screen: {
    type: 'screen',
    title: 'Scripted screen',
    body: [
      { type: 'metric', label: 'Pulse', value: '61', unit: 'bpm' },
      { type: 'button', label: 'Stop', role: 'destructive', onTap: 'h1' },
    ],
  },
  canGoBack: false,
  renderId: 1,
  depth: 0,
}

/**
 * @param {object} options
 * @param {{ base: string, token: string }} options.device from the `device:` line
 * @param {string} [options.platform] 'watchos' or 'wearos'
 * @param {string} [options.name]
 * @param {unknown} [options.payload] what the render event carries
 */
export function createDeviceClient({
  device,
  platform = 'wearos',
  name = 'Scripted watch',
  payload = devicePayload,
}) {
  const commands = []
  let session
  let running = false
  let loop

  const call = (route, query, init) =>
    fetch(
      `${device.base}/__wear/device/${route}?${new URLSearchParams({ token: device.token, ...query })}`,
      init,
    )
  const post = async events => {
    const res = await call('events', { session }, { method: 'POST', body: JSON.stringify(events) })
    // The relay answers 204 and drops events that are not shaped like events; it does not
    // judge the payload. Anything else is a refusal the check should report at once.
    if (!res.ok)
      throw new Error(`the relay refused the events: HTTP ${res.status} ${await res.text()}`)
    return res
  }

  const render = () => {
    const at = Date.now()
    return post([
      {
        type: 'render',
        at,
        screenId: 'home',
        renderId: payload.renderId ?? 1,
        depth: payload.depth ?? 0,
        payload,
        durationMs: 1,
        bytes: JSON.stringify(payload).length,
      },
    ])
  }

  const hello = async () => {
    const res = await call(
      'hello',
      {},
      {
        method: 'POST',
        body: JSON.stringify({
          clientId: 'e2e-device',
          platform,
          appId: 'com.example.scripted',
          name,
          protocolVersion: 1,
        }),
      },
    )
    if (!res.ok) throw new Error(`hello was refused: HTTP ${res.status}`)
    session = (await res.json()).sessionId
    const at = Date.now()
    await post([
      {
        type: 'hello',
        at,
        appId: 'com.example.scripted',
        platform,
        protocolVersion: 1,
        schemaVersion: 1,
      },
    ])
    await render()
  }

  const poll = async () => {
    while (running) {
      const res = await call('commands', { session, wait: '2' }).catch(() => undefined)
      if (!running) return
      if (!res) {
        await new Promise(resolve => setTimeout(resolve, 200)) // retry pacing after a failed request
        continue
      }
      if (res.status === 404) {
        await hello()
        continue
      }
      for (const command of await res.json()) {
        commands.push(command)
        // Answer a snapshot request the way the app does, so a tool can redraw.
        if (command.type === 'requestSnapshot') await render()
      }
    }
  }

  return {
    commands,
    get session() {
      return session
    },
    async start() {
      await hello()
      running = true
      loop = poll()
    },
    /** Post a new render (for example an invalid payload) as the device. */
    postRender: render,
    waitForCommand: (predicate, description, timeout = 10000) =>
      waitFor(() => commands.find(predicate), description, { timeout }),
    async stop() {
      running = false
      await Promise.race([loop, new Promise(resolve => setTimeout(resolve, 3000))]) // long poll ends within its wait
    },
  }
}
