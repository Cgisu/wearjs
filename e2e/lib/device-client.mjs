// A scripted device: speaks the session protocol that `wear dev --devices`
// exposes, the way a development build of the app does. It says hello, posts a
// render, long-polls for commands and records each one. A channel instruction
// in the commands (`{ channel: 'reload', bundle }`) is handled like the app's
// channel handles it: the bundle is fetched from the bundle route, its build id
// is checked against the instruction, and the device says hello again and posts
// the render of its new script (here, the same screen with the build in its
// title).
//
// With `scriptFromBundle`, the device also runs the bundle the server serves, as a
// real app does: it reads the content id from the bundle's first line, names it in
// its hello event (`bundleId`) and can report errors whose stacks point at
// positions of that text.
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
 * @param {boolean} [options.scriptFromBundle] run the served bundle and report its content id
 * @param {string} [options.shell] the shell fingerprint of the build; `wear dev` reloads only
 *   an app whose fingerprint matches the project's
 * @param {number} [options.protocolVersion] the developer-tools protocol the device speaks
 * @param {(script: string) => string[]} [options.recordScript] with `scriptFromBundle`: plays a
 *   script that has the recorder in front of it and returns the texts of the records it posted
 */
export function createDeviceClient({
  device,
  platform = 'wearos',
  name = 'Scripted watch',
  clientId = 'e2e-device',
  payload = devicePayload,
  scriptFromBundle = false,
  shell,
  protocolVersion = 1,
  recordScript,
}) {
  const commands = []
  const reloads = []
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

  // The render of the script that runs now: after a reload, the title names the build.
  let build
  // The script the device runs: its text and the content id its first line declares.
  let script
  const readScript = source => ({
    text: source,
    id: /^var __WEAR_BUNDLE_ID__ = "([0-9a-f]{16})";/.exec(source)?.[1],
  })
  const current = () =>
    build === undefined
      ? payload
      : {
          ...payload,
          screen: { ...payload.screen, title: `${payload.screen.title} (build ${build})` },
        }
  const render = () => {
    const at = Date.now()
    const shown = current()
    return post([
      {
        type: 'render',
        at,
        screenId: 'home',
        renderId: shown.renderId ?? 1,
        depth: shown.depth ?? 0,
        payload: shown,
        durationMs: 1,
        bytes: JSON.stringify(shown).length,
      },
    ])
  }

  // Between the session's hello and the hello event: a script that records
  // posts its header and records first, as the recorder does.
  const hello = async (recordsOf = []) => {
    const res = await call(
      'hello',
      {},
      {
        method: 'POST',
        body: JSON.stringify({
          clientId,
          // After a reload, the build the script came from; absent while it runs its built-in script.
          ...(build === undefined ? {} : { bundle: build }),
          platform,
          appId: 'com.example.scripted',
          name,
          protocolVersion,
          ...(shell === undefined ? {} : { shell }),
        }),
      },
    )
    if (!res.ok) throw new Error(`hello was refused: HTTP ${res.status}`)
    session = (await res.json()).sessionId
    if (scriptFromBundle && script === undefined) {
      // The built-in script is the bundle of the build the server started with.
      const served = await call('bundle', { session })
      if (!served.ok) throw new Error(`the bundle route answered HTTP ${served.status}`)
      script = readScript(await served.text())
    }
    if (recordsOf.length > 0) {
      await post(recordsOf.map((text, seq) => ({ type: 'record', at: Date.now(), seq, text })))
    }
    const at = Date.now()
    await post([
      {
        type: 'hello',
        at,
        appId: 'com.example.scripted',
        platform,
        protocolVersion,
        schemaVersion: 1,
        ...(script?.id === undefined ? {} : { bundleId: script.id }),
      },
    ])
    await render()
  }

  // What the app's channel does with a reload instruction.
  const reload = async instruction => {
    const res = await call('bundle', { session })
    const source = await res.text()
    const id = res.headers.get('x-wear-bundle-id')
    const record = {
      bundle: instruction.bundle,
      status: res.status,
      id,
      bytes: Buffer.byteLength(source),
    }
    reloads.push(record)
    // A newer build exists: its own instruction follows.
    if (res.status !== 200 || id !== instruction.bundle) return
    build = instruction.bundle
    if (scriptFromBundle) script = readScript(source)
    // A script with the recorder in front of it posts what the recorder
    // records; `recordScript(source)` plays it and gives the record texts.
    await hello(source.includes('__wearRecorder') && recordScript ? recordScript(source) : [])
    record.restarted = true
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
        if (command.channel === 'reload') {
          await reload(command)
          continue
        }
        commands.push(command)
        // Answer a snapshot request the way the app does, so a tool can redraw.
        if (command.type === 'requestSnapshot') await render()
      }
    }
  }

  return {
    commands,
    reloads,
    get session() {
      return session
    },
    async start() {
      await hello()
      running = true
      loop = poll()
    },
    /** The script the device runs (`scriptFromBundle`): its text and content id. */
    get script() {
      return script
    },
    /**
     * Report an error the app caught, as the runtime's `error` event does; `stack`
     * is the text an engine printed.
     */
    reportError: ({ name = 'Error', message, stack, context = 'handler on screen "home"' }) =>
      post([
        {
          type: 'error',
          at: Date.now(),
          context,
          name,
          message,
          stack,
          ...(script?.id === undefined ? {} : { bundleId: script.id }),
        },
      ]),
    /** Post a new render (for example an invalid payload) as the device. */
    postRender: render,
    /** Post developer-tools events as the device's app does (a `navigation` event, for one). */
    postEvents: events => post(events),
    waitForCommand: (predicate, description, timeout = 10000) =>
      waitFor(() => commands.find(predicate), description, { timeout }),
    /** Wait for a reload instruction to be fetched and acted on (the device said hello again). */
    waitForReload: (predicate, description, timeout = 15000) =>
      waitFor(() => reloads.find(item => item.restarted && predicate(item)), description, {
        timeout,
      }),
    async stop() {
      running = false
      await Promise.race([loop, new Promise(resolve => setTimeout(resolve, 3000))]) // long poll ends within its wait
    },
  }
}
