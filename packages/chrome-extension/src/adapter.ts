import type { DevtoolsCommand, DevtoolsEvent } from '@wearjs/core/devtools'
import type { ColorScheme, HostAdapter } from '@wearjs/devtools/host'
import type { FramePosition, ResolvedFrame } from '@wearjs/devtools/model'
import {
  askExpression,
  followExpression,
  highlightExpression,
  installExpression,
  NO_EDITOR_MESSAGE,
  POLL_EXPRESSION,
  sendExpression,
} from './bridge'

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

/** A device session the dev page lists (its `sessions` message). */
export interface DeviceSession {
  id: string
  platform: string
  appId?: string
  name?: string
  status: string
  connectedAt?: number
}

/** The selector's label of a session, as the dev page writes it. */
export const sessionLabel = (session: DeviceSession): string =>
  `${session.platform} · ${session.name ?? session.appId ?? session.id} (${session.status})`

/** How long an answer from the page (source positions, the editor) is waited for. */
export const ANSWER_TIMEOUT_MS = 15_000

/**
 * After the panel starts over on another target, how long it waits for a
 * `hello` before it asks the app for a snapshot, as the inspector does when it
 * opens: a hook replays a bounded buffer, which may no longer hold the hello.
 */
export const SNAPSHOT_DELAY_MS = 600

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
  /**
   * The device sessions the page lists and the one the panel follows (`null`:
   * the app in the page). Called when either changes, and with an empty list
   * after a navigation.
   */
  onTargets?(sessions: readonly DeviceSession[], selected: string | null): void
  /** The session the panel followed is gone; the panel follows the page's app again. */
  onTargetLost?(session: DeviceSession | undefined): void
}

/** The adapter of the panel: the inspector's adapter, and the choice of what it follows. */
export interface ExtensionAdapter extends HostAdapter {
  /** Follow a device session the page lists, or the app in the page (`null`); the session starts over. */
  attach(session: string | null): void
}

interface Answer {
  id: number
  value?: unknown
  none?: boolean
  failed?: boolean
}

interface PollResult {
  status: 'attached' | 'no-hook' | 'missing'
  dropped: number
  picks: string[]
  events: DevtoolsEvent[]
  answers: Answer[]
  /** The listed sessions when they changed since the last poll. */
  sessions?: DeviceSession[]
  target: string | null
  reset: boolean
  lost: string | null
}

const isSession = (value: unknown): value is DeviceSession =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as DeviceSession).id === 'string' &&
  typeof (value as DeviceSession).platform === 'string'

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
    answers: Array.isArray(value.answers)
      ? value.answers.filter((answer): answer is Answer => typeof answer?.id === 'number')
      : [],
    ...(Array.isArray(value.sessions) ? { sessions: value.sessions.filter(isSession) } : {}),
    target: typeof value.target === 'string' ? value.target : null,
    reset: value.reset === true,
    lost: typeof value.lost === 'string' ? value.lost : null,
  }
}

/** A source position from the page's answer; undefined for anything else. */
const asFrame = (value: unknown): ResolvedFrame | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const item = value as Record<string, unknown>
  if (
    typeof item.file !== 'string' ||
    typeof item.line !== 'number' ||
    (item.column !== undefined && typeof item.column !== 'number') ||
    typeof item.inProject !== 'boolean'
  ) {
    return undefined
  }
  return {
    file: item.file,
    line: item.line,
    ...(typeof item.column === 'number' ? { column: item.column } : {}),
    ...(typeof item.name === 'string' ? { name: item.name } : {}),
    inProject: item.inProject,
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
export function createExtensionAdapter(options: ExtensionAdapterOptions): ExtensionAdapter {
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
  // What the panel follows, the sessions on offer, and the answers it waits for.
  let selected: string | null = null
  let sessions: DeviceSession[] = []
  let nextAsk = 0
  const waiting = new Map<
    number,
    { settle(answer: Answer): void; timer: ReturnType<typeof setTimeout> }
  >()
  let pollSoon: (() => void) | undefined
  // Drop the events of a poll already on its way: they belong to the target before.
  let retarget: (() => void) | undefined
  // Whether a hello arrived since the panel started over, and the timer that asks for one.
  let sawHello = true
  let helloTimer: ReturnType<typeof setTimeout> | undefined

  const announce = (): void => {
    options.onTargets?.(sessions, selected)
  }

  const settle = (id: number, answer: Answer): void => {
    const item = waiting.get(id)
    if (item) {
      clearTimeout(item.timer)
      waiting.delete(id)
      item.settle(answer)
    }
  }

  // Questions whose answers can no longer come: the page went away.
  const settleAll = (): void => {
    for (const id of Array.from(waiting.keys())) {
      settle(id, { id, none: true })
    }
  }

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

  const stopWaitingForHello = (): void => {
    if (helloTimer !== undefined) {
      clearTimeout(helloTimer)
      helloTimer = undefined
    }
  }

  // The session starts over: ask for a snapshot when no hello comes in time.
  const expectHello = (): void => {
    stopWaitingForHello()
    sawHello = false
    helloTimer = setTimeout(() => {
      helloTimer = undefined
      if (!sawHello && connected) {
        run(sendExpression({ type: 'requestSnapshot' }), ok => {
          if (ok) {
            pollSoon?.()
          }
        })
      }
    }, SNAPSHOT_DELAY_MS)
  }

  // One question to the page; its answer comes back with a poll.
  const ask = (kind: 'frames' | 'open', data: unknown): Promise<Answer> =>
    new Promise(resolve => {
      const id = ++nextAsk
      const timer = setTimeout(() => settle(id, { id, none: true }), ANSWER_TIMEOUT_MS)
      waiting.set(id, { settle: resolve, timer })
      if (!connected) {
        settle(id, { id, none: true })
        return
      }
      run(askExpression(id, kind, data), (ok, result) => {
        if (!ok || result !== true) {
          settle(id, { id, none: true })
          return
        }
        pollSoon?.()
      })
    })

  return {
    storage: createStorage(options.storagePrefix ?? 'wear-devtools:'),
    colorScheme: chromeThemeScheme(api.themeName),

    attach(session) {
      if (session === selected || !connected) {
        return
      }
      selected = session
      retarget?.()
      onReset?.()
      expectHello()
      run(followExpression(session), () => pollSoon?.())
      announce()
    },

    // Positions are mapped by the dev server behind the page: the page's
    // script for the app in the page, the session's script for a device.
    async resolveFrames(positions: readonly FramePosition[]) {
      const answer = await ask('frames', positions)
      if (answer.failed) {
        throw new Error('the page could not map the positions')
      }
      const values = Array.isArray(answer.value) ? (answer.value as unknown[]) : undefined
      return positions.map((_, index): ResolvedFrame | null | undefined =>
        values ? (asFrame(values[index]) ?? null) : undefined,
      )
    },

    async openInEditor(file: string, line: number, column?: number) {
      const answer = await ask(
        'open',
        column === undefined ? { file, line } : { file, line, column },
      )
      if (answer.none || answer.failed) {
        return { message: NO_EDITOR_MESSAGE }
      }
      const value = answer.value as { message?: unknown } | null
      return value && typeof value.message === 'string' && value.message
        ? { message: value.message }
        : undefined
    },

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

      pollSoon = () => {
        if (!stopped && !inflight) {
          schedule(100)
        }
      }
      retarget = () => {
        generation += 1
        inflight = false
      }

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
          if (stopped) {
            return
          }
          if (mine !== generation) {
            // Its events belong to the target before; its answers are still answers.
            try {
              parsePoll(result).answers.forEach(answer => settle(answer.id, answer))
            } catch {
              // Nothing to take from it.
            }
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
            // document.open); put it back. It follows the page's app again.
            install()
            settleAll()
            if (selected !== null || sessions.length > 0) {
              selected = null
              sessions = []
              onReset?.()
              announce()
            }
            schedule(activeMs)
            return
          }
          for (const answer of poll.answers) {
            settle(answer.id, answer)
          }
          let changed = false
          // Named from the list it was chosen from, which may no longer hold it.
          const lost = poll.lost === null ? undefined : sessions.find(item => item.id === poll.lost)
          if (poll.sessions) {
            sessions = poll.sessions
            changed = true
          }
          if (poll.lost !== null) {
            options.onTargetLost?.(lost)
          }
          if (poll.target !== selected) {
            selected = poll.target
            changed = true
          }
          if (poll.reset) {
            onReset?.()
            expectHello()
          }
          if (changed) {
            announce()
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
            if (event.type === 'hello') {
              sawHello = true
            }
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
        settleAll()
        selected = null
        sessions = []
        onReset?.()
        announce()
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
          pollSoon = undefined
          stopWaitingForHello()
          settleAll()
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
