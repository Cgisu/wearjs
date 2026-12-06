/**
 * The session of a replay on a running `wear dev` (`wear replay --to`): the
 * replay says hello to the device routes as a device named after the
 * recording, and hands each batch of developer-tools events its script posts
 * to the server, so the page mirrors the replay and the inspector reads it.
 *
 * The replay runs on this process's main thread and holds it, for a debugger's
 * pause as well. The batches therefore go out from a worker thread: the main
 * thread only hands them over, and a pause does not stop what was handed over.
 */

import { Worker } from 'worker_threads'
import { WEAR_VERSIONS } from '@wearjs/core'
import { DEVICE_ROUTE } from '../commands/dev-sessions'

export interface ReplayLinkOptions {
  /** The server's address, as the `device:` line of `wear dev --devices` prints it. */
  base: string
  /** The device token of that line. */
  token: string
  /** The recording's name: the session is `replay of <name>`. */
  name: string
  platform: string
  appId?: string
}

export interface ReplayLink {
  /** Hands a batch (a JSON array of events) to the server; returns at once. */
  post(json: string): void
  /** Waits until every batch handed over has been sent, and ends the link. */
  close(): Promise<void>
}

/** The code of the worker: it posts what it is handed, in order, and says when it has. */
const WORKER = `
const { parentPort, workerData } = require('worker_threads')
let sent = Promise.resolve()
parentPort.on('message', message => {
  if (message.done) {
    sent.then(() => parentPort.postMessage({ closed: true }))
    return
  }
  sent = sent.then(() =>
    fetch(workerData.url, { method: 'POST', body: message.json }).catch(() => undefined),
  )
})
`

/** Says hello for the replay and starts the worker; throws with the server's refusal. */
export async function openReplayLink(options: ReplayLinkOptions): Promise<ReplayLink> {
  const query = (extra: Record<string, string>): string =>
    new URLSearchParams({ token: options.token, ...extra }).toString()
  const response = await fetch(`${options.base}${DEVICE_ROUTE.hello}?${query({})}`, {
    method: 'POST',
    body: JSON.stringify({
      clientId: `replay-${options.name}`.slice(0, 128),
      platform: options.platform,
      ...(options.appId === undefined ? {} : { appId: options.appId }),
      name: `replay of ${options.name}`.slice(0, 128),
      protocolVersion: WEAR_VERSIONS.devtools,
      replay: true,
    }),
  })
  if (!response.ok) {
    throw new Error(
      `The dev server at ${options.base} refused the replay's session (HTTP ${response.status}). The address and the token are on the "device:" line of "wear dev --devices".`,
    )
  }
  const { sessionId } = (await response.json()) as { sessionId: string }
  const worker = new Worker(WORKER, {
    eval: true,
    workerData: { url: `${options.base}${DEVICE_ROUTE.events}?${query({ session: sessionId })}` },
  })
  let closing: Promise<void> | undefined
  return {
    post(json) {
      worker.postMessage({ json })
    },
    close() {
      closing ??= new Promise<void>(resolve => {
        worker.once('message', () => {
          void worker.terminate().then(() => resolve())
        })
        worker.once('error', () => resolve())
        worker.postMessage({ done: true })
      })
      return closing
    },
  }
}
