import type { PluginListenerHandle } from './types'
import { reportError } from './report'

export type EventListener<T = unknown> = (data: T) => void

/**
 * Minimal synchronous event emitter used by the runtime and by plugins.
 * Listener errors are isolated so one failing listener cannot break others.
 */
export class EventEmitter {
  private listeners = new Map<string, Set<EventListener>>()

  addListener<T = unknown>(event: string, listener: EventListener<T>): PluginListenerHandle {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener as EventListener)
    return {
      remove: () => {
        set.delete(listener as EventListener)
        // A handle removed again after its set emptied must not drop the set
        // that listeners added since then live in.
        if (set.size === 0 && this.listeners.get(event) === set) {
          this.listeners.delete(event)
        }
      },
    }
  }

  emit<T = unknown>(event: string, data?: T): void {
    const set = this.listeners.get(event)
    if (!set) {
      return
    }
    for (const listener of Array.from(set)) {
      try {
        listener(data)
      } catch (error) {
        // A misbehaving listener must not prevent delivery to the rest.
        reportError(error, `listener for "${event}"`)
      }
    }
  }

  removeAllListeners(event?: string): void {
    if (event === undefined) {
      this.listeners.clear()
    } else {
      this.listeners.delete(event)
    }
  }

  listenerCount(event: string): number {
    return this.listeners.get(event)?.size ?? 0
  }
}
