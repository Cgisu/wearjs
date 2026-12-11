/**
 * The dev page inside the preview panel's frame, driven over the DevTools
 * protocol of the check's own editor instance: scripts/test-editor.mjs starts
 * that editor with a debugging port on the loopback address and passes the
 * port in the fixture. The shipped extension opens and reads no such port.
 *
 * The page is an out-of-process frame of the webview, listed as an `iframe`
 * target; one WebSocket to the editor's browser endpoint carries the commands
 * of the frame's session (flattened sessions).
 */

interface Pending {
  resolve(value: Record<string, unknown>): void
  reject(error: Error): void
  method: string
}

interface ProtocolEvent {
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

/** One attached frame: evaluate in it, and the events of its session. */
export interface Frame {
  /** The value of an expression, by value; throws on an exception. */
  evaluate<T = unknown>(expression: string, userGesture?: boolean): Promise<T>
  /** Events of the frame's session since it was attached. */
  readonly events: ProtocolEvent[]
}

export interface EditorProtocol {
  /** Attach to the frame whose URL `match` accepts, once it is listed. */
  frame(match: (url: string) => boolean, timeout?: number): Promise<Frame>
  close(): void
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

export async function connectEditor(port: number): Promise<EditorProtocol> {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`)
  const { webSocketDebuggerUrl } = (await response.json()) as { webSocketDebuggerUrl: string }
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error('could not connect to the editor over its debugging port'))
  })
  let next = 0
  const pending = new Map<number, Pending>()
  const events: ProtocolEvent[] = []
  ws.onmessage = event => {
    const message = JSON.parse(String(event.data)) as {
      id?: number
      error?: { message: string }
      result?: Record<string, unknown>
    } & ProtocolEvent
    if (message.id === undefined) {
      events.push(message)
      return
    }
    const entry = pending.get(message.id)
    if (!entry) {
      return
    }
    pending.delete(message.id)
    if (message.error) {
      entry.reject(new Error(`${entry.method}: ${message.error.message}`))
    } else {
      entry.resolve(message.result ?? {})
    }
  }
  const send = (
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++next
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`${method} got no answer within 15 s`))
      }, 15_000)
      pending.set(id, {
        resolve: value => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: error => {
          clearTimeout(timer)
          reject(error)
        },
        method,
      })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })

  return {
    async frame(match, timeout = 30_000) {
      const deadline = Date.now() + timeout
      let target: { targetId: string } | undefined
      while (!target) {
        const { targetInfos } = (await send('Target.getTargets')) as {
          targetInfos: { targetId: string; type: string; url: string }[]
        }
        target = targetInfos.find(info => info.type === 'iframe' && match(info.url))
        if (!target) {
          if (Date.now() > deadline) {
            throw new Error('the preview frame is not among the editor targets')
          }
          await sleep(250)
        }
      }
      const { sessionId } = (await send('Target.attachToTarget', {
        targetId: target.targetId,
        flatten: true,
      })) as { sessionId: string }
      for (const domain of ['Runtime', 'Page']) {
        await send(`${domain}.enable`, {}, sessionId)
      }
      return {
        get events() {
          return events.filter(event => event.sessionId === sessionId)
        },
        async evaluate<T>(expression: string, userGesture = false): Promise<T> {
          const result = (await send(
            'Runtime.evaluate',
            { expression, returnByValue: true, awaitPromise: true, userGesture },
            sessionId,
          )) as {
            result?: { value?: unknown }
            exceptionDetails?: { text?: string; exception?: { description?: string } }
          }
          if (result.exceptionDetails) {
            const details = result.exceptionDetails
            throw new Error(
              `evaluation failed: ${details.exception?.description ?? details.text ?? ''}`.slice(
                0,
                300,
              ),
            )
          }
          return result.result?.value as T
        },
      }
    },
    close: () => ws.close(),
  }
}
