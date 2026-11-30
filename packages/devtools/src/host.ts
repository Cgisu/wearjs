import type { DevtoolsCommand, DevtoolsEvent, DevtoolsGlobalHook } from '@wearjs/core/devtools'

/** A live link to an app: send commands, stop listening. */
export interface Connection {
  send(command: DevtoolsCommand): void
  disconnect(): void
}

export interface HostStorage {
  get(key: string): string | null
  set(key: string, value: string): void
}

/**
 * Everything the inspector needs from the place it is embedded in: a page
 * served by the dev server, a browser DevTools panel or an editor webview.
 * Only `connect` and `storage` are required; the rest are optional features.
 */
export interface HostAdapter {
  /**
   * Start delivering protocol events to `onEvent`, past ones first.
   * Events of unknown type are passed on as they are.
   */
  connect(onEvent: (event: DevtoolsEvent) => void): Connection
  storage: HostStorage
  /** Open a source location in the editor. The UI offers it only when present. */
  openInEditor?(file: string, line: number, column?: number): void
  /** Outline the element for a payload path in the preview; `null` clears it. */
  highlight?(path: string | null): void
  /** Called when the user picks an element in the preview. Returns an unsubscribe. */
  onPreviewSelect?(listener: (path: string) => void): () => void
  /** Overrides `prefers-color-scheme`. */
  colorScheme?: 'light' | 'dark'
}

type HookHost = { __WEAR_DEVTOOLS__?: DevtoolsGlobalHook }

export interface PageHookOptions extends Pick<
  HostAdapter,
  'openInEditor' | 'highlight' | 'onPreviewSelect' | 'colorScheme'
> {
  /** Delay between looks for the hook, in milliseconds. Default 250. */
  retryDelayMs?: number
  /** How many times to look before giving up. Default 40 (about 10 seconds). */
  maxAttempts?: number
  /** Prefix of the keys the adapter writes to `localStorage`. Default `wear-devtools:`. */
  storagePrefix?: string
}

/** `localStorage` behind try/catch, with a per-instance memory fallback. */
export function createStorage(prefix = 'wear-devtools:'): HostStorage {
  const memory = new Map<string, string>()
  return {
    get(key) {
      try {
        const stored = globalThis.localStorage?.getItem(prefix + key)
        if (stored !== undefined && stored !== null) {
          return stored
        }
      } catch {
        // Storage can be blocked or unavailable; fall back to memory.
      }
      return memory.get(key) ?? null
    },
    set(key, value) {
      memory.set(key, value)
      try {
        globalThis.localStorage?.setItem(prefix + key, value)
      } catch {
        // Kept in memory only.
      }
    },
  }
}

/**
 * Connect to `globalThis.__WEAR_DEVTOOLS__` in the same page. The app script
 * may load after the tools, so the hook is looked up on a short bounded timer;
 * once found, the buffered events are replayed and then the stream follows.
 */
export function createPageHookAdapter(options: PageHookOptions = {}): HostAdapter {
  const { retryDelayMs = 250, maxAttempts = 40, storagePrefix, ...features } = options
  return {
    ...features,
    storage: createStorage(storagePrefix),
    connect(onEvent) {
      let hook: DevtoolsGlobalHook | undefined
      let unsubscribe: (() => void) | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      let stopped = false
      let attempts = 0

      const attach = (): boolean => {
        const found = (globalThis as HookHost).__WEAR_DEVTOOLS__
        if (!found) {
          return false
        }
        hook = found
        // Replay and subscribe in one step so no event is delivered twice or lost.
        for (const event of found.buffered()) {
          onEvent(event)
        }
        unsubscribe = found.subscribe(onEvent)
        return true
      }

      const look = (): void => {
        timer = undefined
        if (stopped || attach()) {
          return
        }
        attempts++
        if (attempts < maxAttempts) {
          timer = setTimeout(look, retryDelayMs)
        }
      }
      look()

      return {
        send(command) {
          if (!stopped) {
            hook?.send(command)
          }
        },
        disconnect() {
          stopped = true
          if (timer !== undefined) {
            clearTimeout(timer)
            timer = undefined
          }
          unsubscribe?.()
          unsubscribe = undefined
          hook = undefined
        },
      }
    },
  }
}

export interface ReplayOptions {
  /** Answer a command with events delivered right after it (a stand-in for the app). */
  respond?: (command: DevtoolsCommand) => DevtoolsEvent[] | void
  colorScheme?: 'light' | 'dark'
}

export interface ReplayAdapter extends HostAdapter {
  /** Commands sent through the connection, oldest first. */
  readonly commands: DevtoolsCommand[]
  /** Paths passed to `highlight`, oldest first. */
  readonly highlights: (string | null)[]
  /** Calls to `openInEditor`. */
  readonly opened: { file: string; line: number; column?: number }[]
  /** Simulate a pick in the preview. */
  pickInPreview(path: string): void
}

/**
 * Feed a recorded list of events to the inspector and record what it sends
 * back. Used by tests and by the static demo page.
 */
export function createReplayAdapter(
  events: readonly DevtoolsEvent[],
  options: ReplayOptions = {},
): ReplayAdapter {
  const commands: DevtoolsCommand[] = []
  const highlights: (string | null)[] = []
  const opened: { file: string; line: number; column?: number }[] = []
  const pickers = new Set<(path: string) => void>()
  const memory = new Map<string, string>()
  let deliver: ((event: DevtoolsEvent) => void) | undefined

  return {
    commands,
    highlights,
    opened,
    colorScheme: options.colorScheme,
    storage: {
      get: key => memory.get(key) ?? null,
      set: (key, value) => {
        memory.set(key, value)
      },
    },
    connect(onEvent) {
      deliver = onEvent
      for (const event of events) {
        onEvent(event)
      }
      return {
        send(command) {
          commands.push(command)
          for (const event of options.respond?.(command) ?? []) {
            deliver?.(event)
          }
        },
        disconnect() {
          deliver = undefined
        },
      }
    },
    openInEditor(file, line, column) {
      opened.push(column === undefined ? { file, line } : { file, line, column })
    },
    highlight(path) {
      highlights.push(path)
    },
    onPreviewSelect(listener) {
      pickers.add(listener)
      return () => {
        pickers.delete(listener)
      }
    },
    pickInPreview(path) {
      for (const listener of Array.from(pickers)) {
        listener(path)
      }
    },
  }
}
