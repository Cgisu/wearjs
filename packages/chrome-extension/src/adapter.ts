import type { DevtoolsCommand, DevtoolsEvent } from '@wearjs/core/devtools'
import type { ColorScheme, HostAdapter } from '@wearjs/devtools/host'
import { highlightExpression, installExpression, POLL_EXPRESSION, sendExpression } from './bridge'

/** What the callback of `inspectedWindow.eval` reports for a failed evaluation. */
export interface EvalException {
  isError?: boolean
  isException?: boolean
  code?: string
  description?: string
  value?: unknown
}

/**
 * The slice of the extension API the adapter uses, injected so it runs in
 * Node. `eval` is `chrome.devtools.inspectedWindow.eval`, `onNavigated` is
 * `chrome.devtools.network.onNavigated`, `themeName` is
 * `chrome.devtools.panels.themeName` and `setThemeChangeHandler` is
 * `chrome.devtools.panels.setThemeChangeHandler` (Chrome 99 and later).
 */
export interface ExtensionApi {
  eval(
    expression: string,
    callback: (result: unknown, exception?: EvalException | null) => void,
  ): void
  onNavigated: {
    addListener(listener: (url: string) => void): void
    removeListener(listener: (url: string) => void): void
  }
  themeName?: string
  setThemeChangeHandler?(handler: (themeName: string) => void): void
}

/**
 * The scheme for a DevTools theme name: `dark` is dark; anything else
 * (`default`, or no name) is light.
 */
export const chromeThemeScheme = (themeName: unknown): ColorScheme =>
  themeName === 'dark' ? 'dark' : 'light'

export interface ExtensionAdapterOptions {
  api: ExtensionApi
  /** The page navigated: forget everything the session knows. */
  onReset?(): void
  /** A short message while the page cannot be read; `null` clears it. */
  onProblem?(message: string | null): void
  /** Poll delay while events arrive, in milliseconds. Default 250. */
  activeIntervalMs?: number
  /** Poll delay when idle, without a hook, or after an error. Default 1000. */
  idleIntervalMs?: number
  /** Consecutive failed polls before `onProblem` is called. Default 5. */
  failureLimit?: number
  /** Prefix of the keys written to `localStorage`. Default `wear-devtools:`. */
  storagePrefix?: string
  /**
   * Whether the inspected page has a wear.js app: `true` once the hook is
   * found, `false` after `absentAfter` polls in a row without it (counted
   * from the start and from each navigation). Called on changes only.
   */
  onPresence?(present: boolean): void
  /** Polls without the hook before the page counts as having no app. Default 3. */
  absentAfter?: number
}

interface PollResult {
  status: 'attached' | 'no-hook' | 'missing'
  dropped: number
  picks: string[]
  events: DevtoolsEvent[]
}

const parsePoll = (result: unknown): PollResult => {
  const value = JSON.parse(String(result)) as Partial<PollResult> | null
  if (
    !value ||
    (value.status !== 'attached' && value.status !== 'no-hook' && value.status !== 'missing')
  ) {
    throw new Error('unexpected reply from the page')
  }
  return {
    status: value.status,
    dropped: typeof value.dropped === 'number' ? value.dropped : 0,
    picks: Array.isArray(value.picks) ? value.picks : [],
    events: Array.isArray(value.events) ? value.events : [],
  }
}

const describe = (exception: EvalException | null | undefined): string => {
  if (!exception) {
    return 'unknown error'
  }
  const detail = exception.description ?? exception.value ?? exception.code
  return typeof detail === 'string' && detail ? detail : 'evaluation failed'
}

const createStorage = (prefix: string): HostAdapter['storage'] => {
  const memory = new Map<string, string>()
  return {
    get(key) {
      try {
        const stored = globalThis.localStorage?.getItem(prefix + key)
        if (stored !== undefined && stored !== null) {
          return stored
        }
      } catch {
        // Storage can be blocked; fall back to memory.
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
 * A `HostAdapter` that reaches the inspected tab only through
 * `inspectedWindow.eval`: a bridge in the page queues protocol events and the
 * adapter drains the queue on a timer.
 */
export function createExtensionAdapter(options: ExtensionAdapterOptions): HostAdapter {
  const { api, onReset, onProblem } = options
  const activeMs = options.activeIntervalMs ?? 250
  const idleMs = options.idleIntervalMs ?? 1000
  const failureLimit = options.failureLimit ?? 5
  const absentAfter = options.absentAfter ?? 3
  const pickListeners = new Set<(path: string) => void>()
  const schemeListeners = new Set<(scheme: ColorScheme) => void>()
  let themeHandlerSet = false
  let wantPick = false
  let connected = false

  // `eval` may throw when the DevTools window is closing; that is a failure, not a crash.
  const run = (
    expression: string,
    done?: (ok: boolean, result: unknown, exception?: EvalException | null) => void,
  ): void => {
    try {
      api.eval(expression, (result, exception) => {
        done?.(!(exception && (exception.isError || exception.isException)), result, exception)
      })
    } catch (error) {
      done?.(false, undefined, { description: error instanceof Error ? error.message : undefined })
    }
  }

  return {
    storage: createStorage(options.storagePrefix ?? 'wear-devtools:'),
    colorScheme: chromeThemeScheme(api.themeName),

    // DevTools takes one handler; it is set on the first subscription and
    // fans out to every listener.
    onColorSchemeChange(listener) {
      schemeListeners.add(listener)
      if (!themeHandlerSet && typeof api.setThemeChangeHandler === 'function') {
        themeHandlerSet = true
        try {
          api.setThemeChangeHandler(themeName => {
            const scheme = chromeThemeScheme(themeName)
            for (const each of Array.from(schemeListeners)) {
              each(scheme)
            }
          })
        } catch {
          // An older DevTools without the handler: the theme stays as opened.
        }
      }
      return () => {
        schemeListeners.delete(listener)
      }
    },

    connect(onEvent) {
      let stopped = false
      let generation = 0
      let inflight = false
      let failures = 0
      let reported = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let present: boolean | undefined
      let withoutHook = 0
      connected = true

      const presence = (next: boolean): void => {
        if (present !== next) {
          present = next
          options.onPresence?.(next)
        }
      }

      const schedule = (delay: number): void => {
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        timer = stopped ? undefined : setTimeout(tick, delay)
      }
      const install = (): void => run(installExpression(wantPick))

      const fail = (exception: EvalException | null | undefined): void => {
        failures += 1
        if (failures >= failureLimit && !reported) {
          reported = true
          onProblem?.(`The inspected page cannot be read (${describe(exception)}). Retrying.`)
        }
      }

      const tick = (): void => {
        timer = undefined
        if (stopped || inflight) {
          return
        }
        inflight = true
        const mine = generation
        run(POLL_EXPRESSION, (ok, result, exception) => {
          if (stopped || mine !== generation) {
            return
          }
          inflight = false
          let poll: PollResult | undefined
          if (ok) {
            try {
              poll = parsePoll(result)
            } catch (error) {
              fail({ description: error instanceof Error ? error.message : undefined })
            }
          } else {
            fail(exception)
          }
          if (!poll) {
            schedule(idleMs)
            return
          }
          failures = 0
          if (reported) {
            reported = false
            onProblem?.(null)
          }
          if (poll.status === 'attached') {
            withoutHook = 0
            presence(true)
          } else if (poll.status === 'no-hook') {
            withoutHook += 1
            if (withoutHook >= absentAfter) {
              presence(false)
            }
          }
          if (poll.status === 'missing') {
            // The page lost the bridge without a navigation event (for example a
            // document.open); put it back.
            install()
            schedule(activeMs)
            return
          }
          if (poll.dropped > 0) {
            deliver({
              type: 'log',
              level: 'warn',
              message: `${poll.dropped} protocol events were dropped because they were not read in time`,
              at: Date.now(),
            })
          }
          for (const event of poll.events) {
            deliver(event)
          }
          for (const path of poll.picks) {
            for (const listener of Array.from(pickListeners)) {
              listener(path)
            }
          }
          const active = poll.events.length > 0 || poll.picks.length > 0
          schedule(active ? activeMs : idleMs)
        })
      }

      const deliver = (event: DevtoolsEvent): void => {
        try {
          onEvent(event)
        } catch {
          // A failing consumer must not stop the stream.
        }
      }

      // Navigating replaces the page's global scope, so the bridge is gone and
      // the queue of the old page must not reach the new session.
      const navigated = (): void => {
        if (stopped) {
          return
        }
        generation += 1
        inflight = false
        failures = 0
        withoutHook = 0
        onReset?.()
        install()
        schedule(0)
      }
      api.onNavigated.addListener(navigated)

      install()
      schedule(0)

      return {
        send(command: DevtoolsCommand) {
          if (stopped) {
            return
          }
          run(sendExpression(command), ok => {
            // The app usually answers at once; read the answer soon.
            if (ok && !stopped && !inflight) {
              schedule(100)
            }
          })
        },
        disconnect() {
          stopped = true
          connected = false
          generation += 1
          if (timer !== undefined) {
            clearTimeout(timer)
            timer = undefined
          }
          api.onNavigated.removeListener(navigated)
        },
      }
    },

    highlight(path) {
      run(highlightExpression(path))
    },

    onPreviewSelect(listener) {
      pickListeners.add(listener)
      if (!wantPick) {
        wantPick = true
        if (connected) {
          run(installExpression(true))
        }
      }
      return () => {
        pickListeners.delete(listener)
      }
    },
  }
}
