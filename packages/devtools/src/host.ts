import type { DevtoolsCommand, DevtoolsEvent, DevtoolsGlobalHook } from '@wearjs/core/devtools'
import type { ColorScheme, FramePosition, ResolvedFrame, SessionFrame } from './model'
import { frameAnswers } from './model/frames'

export type { ColorScheme } from './model'

/**
 * An instruction for the shell's development channel of a device session,
 * never passed to the script: `display` dims the screen of a debug build, as
 * the always-on display does, or turns it on again.
 */
export interface DisplayInstruction {
  channel: 'display'
  state: 'dimmed' | 'on'
}

/** A live link to an app: send commands, stop listening. */
export interface Connection {
  send(command: DevtoolsCommand): void
  /** Present for a device session reached through the dev server. */
  instruct?(instruction: DisplayInstruction): void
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
  /**
   * Open a source location in the editor. The UI offers it only when present.
   * A host that can fail in a way the developer should read about (no editor
   * is set up) may return a promise of a `message`; the console shows it once.
   */
  openInEditor?(
    file: string,
    line: number,
    column?: number,
  ): void | Promise<{ message?: string } | void>
  /**
   * Find the developer's source behind positions in a served script. One item
   * per position, `null` for a position that has no source. The console asks
   * after an entry has been drawn and shows the answer when it arrives; the
   * promise may reject, which counts as `null` for every position. `undefined`
   * for a position the host has no answer for leaves that frame as printed.
   */
  resolveFrames?(
    positions: readonly FramePosition[],
  ): Promise<readonly (ResolvedFrame | null | undefined)[]>
  /** Outline the element for a payload path in the preview; `null` clears it. */
  highlight?(path: string | null): void
  /** Called when the user picks an element in the preview. Returns an unsubscribe. */
  onPreviewSelect?(listener: (path: string) => void): () => void
  /**
   * The host's colour scheme when the inspector opens; overrides
   * `prefers-color-scheme` and `prefers-contrast`. Without it the inspector
   * follows the system.
   */
  colorScheme?: ColorScheme
  /**
   * Report later changes of the host's scheme (a theme switch in the browser's
   * DevTools or the editor). Returns an unsubscribe. A plain function, not a
   * method that relies on `this`: hosts copy adapters with spread.
   */
  onColorSchemeChange?(listener: (scheme: ColorScheme) => void): () => void
  /**
   * Write a session file where the developer chooses, with the host's own
   * save dialog or download. The inspector offers Save when present. A host
   * that cannot write may resolve to a `message`, which the inspector shows.
   */
  saveFile?(file: SavedFile): void | Promise<{ message?: string } | void>
  /**
   * Let the developer choose a session file with the host's own file picker,
   * and resolve with its name and text, or with nothing when the choice was
   * cancelled. The inspector offers Open when present; a rejection is shown
   * as a file that could not be read.
   */
  openFile?(): Promise<SavedFile | undefined>
}

/** A file the inspector writes or reads: a session file's name and text. */
export interface SavedFile {
  name: string
  text: string
}

/** The adapter features a host passes through unchanged. */
type SharedFeatures =
  | 'openInEditor'
  | 'resolveFrames'
  | 'highlight'
  | 'onPreviewSelect'
  | 'colorScheme'
  | 'onColorSchemeChange'
  | 'saveFile'
  | 'openFile'

/** The part of `document` the browser's file features use. */
export interface FileDocument {
  createElement(tag: 'a'): HTMLAnchorElement
  createElement(tag: 'input'): HTMLInputElement
  body: Pick<HTMLElement, 'appendChild'>
}

/**
 * Session files through the browser: Save downloads the file (the browser
 * asks where, or puts it in its downloads folder, as it is set up), and Open
 * shows the browser's file chooser. Both need a page with a `document`; the
 * page-hook and relay adapters use them unless the host passes its own or
 * `files: false`.
 */
export function createBrowserFiles(
  doc: FileDocument = globalThis.document,
): Required<Pick<HostAdapter, 'saveFile' | 'openFile'>> {
  return {
    saveFile({ name, text }) {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      const link = doc.createElement('a')
      link.href = url
      link.download = name
      link.hidden = true
      doc.body.appendChild(link)
      link.click()
      link.remove()
      // The download has started from the URL by now; keep it a little longer anyway.
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    },
    openFile() {
      return new Promise<SavedFile | undefined>((resolve, reject) => {
        const input = doc.createElement('input')
        input.type = 'file'
        input.accept = '.json,application/json'
        input.hidden = true
        let settled = false
        const settle = (finish: () => void): void => {
          if (!settled) {
            settled = true
            input.remove()
            finish()
          }
        }
        input.addEventListener('change', () => {
          const chosen = input.files?.[0]
          if (!chosen) {
            settle(() => resolve(undefined))
            return
          }
          chosen.text().then(
            text => settle(() => resolve({ name: chosen.name, text })),
            (error: unknown) => settle(() => reject(error)),
          )
        })
        input.addEventListener('cancel', () => settle(() => resolve(undefined)))
        doc.body.appendChild(input)
        input.click()
      })
    },
  }
}

/** The browser's file features, when there is a page to use them in and the host wants them. */
const browserFiles = (
  files: false | undefined,
  given: Pick<HostAdapter, 'saveFile' | 'openFile'>,
): Pick<HostAdapter, 'saveFile' | 'openFile'> => {
  if (given.saveFile || given.openFile) {
    return { saveFile: given.saveFile, openFile: given.openFile }
  }
  return files === false || typeof globalThis.document === 'undefined' ? {} : createBrowserFiles()
}

type HookHost = { __WEAR_DEVTOOLS__?: DevtoolsGlobalHook }

export interface PageHookOptions extends Pick<HostAdapter, SharedFeatures> {
  /** Delay between looks for the hook, in milliseconds. Default 250. */
  retryDelayMs?: number
  /** How many times to look before giving up. Default 40 (about 10 seconds). */
  maxAttempts?: number
  /** Prefix of the keys the adapter writes to `localStorage`. Default `wear-devtools:`. */
  storagePrefix?: string
  /** `false`: no Save and Open in the inspector. Default: the browser's (`createBrowserFiles`). */
  files?: false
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
  const { retryDelayMs = 250, maxAttempts = 40, storagePrefix, files, ...features } = options
  return {
    ...features,
    ...browserFiles(files, features),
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

/** The part of the `EventSource` API the relay adapter uses. */
export interface EventSourceLike {
  onmessage: ((message: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  close(): void
}

export type RelayProblem = { kind: 'send' | 'stream'; message: string }

export interface RelayFetchInit {
  method: string
  headers: Record<string, string>
  body: string
}

export interface RelayOptions extends Pick<HostAdapter, SharedFeatures> {
  /** Server-sent events stream of one device session (its URL carries the token and session). */
  eventsUrl: string
  /** Endpoint that takes one command per POST for that session. */
  commandsUrl: string
  /** Defaults to `globalThis.EventSource`. */
  EventSource?: new (url: string) => EventSourceLike
  /** Defaults to `globalThis.fetch`. */
  fetch?: (url: string, init: RelayFetchInit) => Promise<{ ok: boolean; status: number }>
  /** Called when a command could not be delivered or the stream is interrupted. */
  onProblem?: (problem: RelayProblem) => void
  /** Prefix of the keys the adapter writes to `localStorage`. Default `wear-devtools:`. */
  storagePrefix?: string
  /** `false`: no Save and Open in the inspector. Default: the browser's (`createBrowserFiles`). */
  files?: false
}

const isEventLike = (value: unknown): value is DevtoolsEvent =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { type?: unknown }).type === 'string'

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Follow an app on a device through the dev server's relay: protocol events
 * arrive on a server-sent events stream (buffered ones first), commands go out
 * as one POST each. Reconnecting is the `EventSource`'s own; a command that
 * cannot be delivered is dropped and reported through `onProblem`, never thrown.
 */
export function createRelayAdapter(options: RelayOptions): HostAdapter {
  const { eventsUrl, commandsUrl, onProblem, storagePrefix } = options
  const report = (problem: RelayProblem): void => {
    try {
      onProblem?.(problem)
    } catch {
      // A failing observer must not break the connection.
    }
  }
  return {
    colorScheme: options.colorScheme,
    onColorSchemeChange: options.onColorSchemeChange,
    openInEditor: options.openInEditor,
    resolveFrames: options.resolveFrames,
    highlight: options.highlight,
    onPreviewSelect: options.onPreviewSelect,
    ...browserFiles(options.files, options),
    storage: createStorage(storagePrefix),
    connect(onEvent) {
      const Source =
        options.EventSource ??
        (globalThis as { EventSource?: RelayOptions['EventSource'] }).EventSource
      const post = options.fetch ?? (globalThis.fetch?.bind(globalThis) as RelayOptions['fetch'])
      let source: EventSourceLike | undefined
      let stopped = false
      if (Source) {
        source = new Source(eventsUrl)
        source.onmessage = message => {
          if (stopped || typeof message.data !== 'string') {
            return
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(message.data)
          } catch {
            return
          }
          if (isEventLike(parsed)) {
            onEvent(parsed)
          }
        }
        source.onerror = () => report({ kind: 'stream', message: 'event stream interrupted' })
      } else {
        report({ kind: 'stream', message: 'EventSource is not available' })
      }
      // A command for the script and an instruction for the shell go the
      // same way; the dev server tells them apart by the `channel` key.
      const postBody = (body: DevtoolsCommand | DisplayInstruction): void => {
        if (stopped) {
          return
        }
        if (!post) {
          report({ kind: 'send', message: 'fetch is not available' })
          return
        }
        try {
          post(commandsUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }).then(
            response => {
              if (!response.ok) {
                report({ kind: 'send', message: `command refused (${response.status})` })
              }
            },
            (error: unknown) => report({ kind: 'send', message: describe(error) }),
          )
        } catch (error) {
          report({ kind: 'send', message: describe(error) })
        }
      }
      return {
        send: postBody,
        instruct: postBody,
        disconnect() {
          stopped = true
          if (source) {
            source.onmessage = null
            source.onerror = null
            source.close()
          }
          source = undefined
        },
      }
    },
  }
}

export interface PlaybackOptions {
  /** Answer a command with events delivered right after it (a stand-in for the app). */
  respond?: (command: DevtoolsCommand) => DevtoolsEvent[] | void
  colorScheme?: ColorScheme
  /**
   * The source positions a saved session had found (`SessionFile.frames`):
   * the adapter answers `resolveFrames` from them, and leaves a position it
   * has no answer for as printed. Without them it has no `resolveFrames`.
   */
  frames?: readonly SessionFrame[]
  /** Also open a source location through the host, after recording the call. */
  openInEditor?: HostAdapter['openInEditor']
}

export interface PlaybackAdapter extends HostAdapter {
  /** Commands sent through the connection, oldest first. */
  readonly commands: DevtoolsCommand[]
  /** Paths passed to `highlight`, oldest first. */
  readonly highlights: (string | null)[]
  /** Calls to `openInEditor`. */
  readonly opened: { file: string; line: number; column?: number }[]
  /** Simulate a pick in the preview. */
  pickInPreview(path: string): void
  /** Simulate a theme switch of the host. */
  changeColorScheme(scheme: ColorScheme): void
}

/**
 * Feed a recorded list of events to the inspector and record what it sends
 * back. Used by tests, by the static demo page, and for an opened session file.
 */
export function createPlaybackAdapter(
  events: readonly DevtoolsEvent[],
  options: PlaybackOptions = {},
): PlaybackAdapter {
  const commands: DevtoolsCommand[] = []
  const highlights: (string | null)[] = []
  const opened: { file: string; line: number; column?: number }[] = []
  const pickers = new Set<(path: string) => void>()
  const schemeListeners = new Set<(scheme: ColorScheme) => void>()
  const memory = new Map<string, string>()
  let deliver: ((event: DevtoolsEvent) => void) | undefined
  const answer = options.frames && frameAnswers(options.frames)

  return {
    commands,
    highlights,
    opened,
    colorScheme: options.colorScheme,
    ...(answer ? { resolveFrames: positions => Promise.resolve(answer(positions)) } : {}),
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
      return options.openInEditor?.(file, line, column)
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
    onColorSchemeChange(listener) {
      schemeListeners.add(listener)
      return () => {
        schemeListeners.delete(listener)
      }
    },
    changeColorScheme(scheme) {
      for (const listener of Array.from(schemeListeners)) {
        listener(scheme)
      }
    },
  }
}
