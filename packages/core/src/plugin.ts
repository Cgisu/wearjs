import { getBridge, sentWithoutCode, type BridgeCallOptions } from './bridge'
import { WearError, codeOfMessage } from './errors'
import { reportError } from './report'
import type { PluginListenerHandle } from './types'

/** Options of {@link BridgePlugin.pullQueue}. */
export interface PullQueueOptions<T, E = T> {
  /** Takes the items the shell holds; an empty list ends a pull. */
  take(): Promise<T[] | undefined>
  /** The listeners each item goes to, in order; nothing is taken while there are none. */
  listeners(): readonly ((event: E) => void)[]
  /** What a listener receives for an item; the item itself by default. */
  eventOf?(item: T): E
  /** Runs after a batch was delivered, so the shell drops it only then. */
  ack?(items: T[]): Promise<unknown>
  /** Names the queue in reported failures, e.g. `PhoneLink queued messages`. */
  context: string
  /** Names a listener in reported failures, e.g. `PhoneLink message listener`. */
  listenerContext: string
}

/** A queue of items the shell holds until the script takes them. */
export interface PullQueue {
  /**
   * Take what the shell holds and deliver it. Pulls that overlap run once
   * more after the current one instead of in parallel. Nothing awaits it, so
   * a failure is reported.
   */
  pull(): void
}

/** The bridge, seen from one plugin. */
export interface BridgePlugin {
  /** The plugin name on the bridge, e.g. `Health`. */
  readonly name: string
  /**
   * Call a native method of the plugin. A failure rejects with a
   * {@link WearError} that names the plugin and the method; a shell that
   * sends no code (older than bridge version 1) gets the one its message tells.
   */
  call<R = unknown>(method: string, args?: unknown, options?: BridgeCallOptions): Promise<R>
  /** Listen to a native event of the plugin. */
  on(event: string, listener: (data: unknown) => void): PluginListenerHandle
  /** A queue the shell holds until the script takes it; see {@link PullQueue}. */
  pullQueue<T, E = T>(options: PullQueueOptions<T, E>): PullQueue
}

/**
 * The bridge for the watch implementation of plugin `name`. The shared
 * bridge is looked up on each call, so this can be made at import time,
 * before a shell has installed its globals.
 *
 * ```ts
 * class BridgeHaptics implements HapticsPlugin {
 *   private native = createBridgePlugin('Haptics')
 *   async play(options: { type: HapticType }): Promise<void> {
 *     await this.native.call('play', options)
 *   }
 * }
 * ```
 */
export function createBridgePlugin(name: string): BridgePlugin {
  const call = <R>(method: string, args: unknown = {}, options?: BridgeCallOptions): Promise<R> =>
    getBridge()
      .call<R>(name, method, args, options)
      .then(undefined, (error: unknown) => {
        // A shell older than bridge version 1 sends no code: the message
        // tells the reason. A code the shell sent is kept as it is.
        if (error instanceof WearError && sentWithoutCode(error)) {
          throw new WearError(error.message, codeOfMessage(error.message), {
            plugin: name,
            method,
          })
        }
        throw error
      })

  const pullQueue = <T, E = T>(options: PullQueueOptions<T, E>): PullQueue => {
    let pulling = false
    let again = false
    const run = async (): Promise<void> => {
      if (options.listeners().length === 0) return
      if (pulling) {
        again = true
        return
      }
      pulling = true
      try {
        do {
          again = false
          const items = await options.take()
          if (!items || items.length === 0) continue
          for (const item of items) {
            const event = options.eventOf ? options.eventOf(item) : (item as unknown as E)
            // A copy: a listener may remove itself or add another.
            for (const listener of options.listeners().slice()) {
              try {
                listener(event)
              } catch (error) {
                reportError(error, options.listenerContext)
              }
            }
          }
          if (options.ack) await options.ack(items)
        } while (again)
      } finally {
        pulling = false
      }
    }
    return {
      pull: () => {
        run().catch((error: unknown) => reportError(error, options.context))
      },
    }
  }

  return {
    name,
    call,
    on: (event, listener) => getBridge().addListener(name, event, listener),
    pullQueue,
  }
}
