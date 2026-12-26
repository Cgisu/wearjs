import { createApp, shallowRef } from 'vue'
import type { App } from 'vue'
import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { createPlaybackAdapter } from '../host'
import type { DisplayInstruction, HostAdapter } from '../host'
import {
  commandsAllowed,
  createSession,
  createSessionFile,
  framePositions,
  parseSessionFile,
  pendingFrames,
  resolveThresholds,
  serializeSessionFile,
  sessionFileInfo,
  sessionFileName,
} from '../model'
import type {
  ColorScheme,
  FramePosition,
  ResolvedFrame,
  SaveOptions,
  Session,
  SessionFile,
  SessionFileInfo,
  SessionLimits,
  SessionSnapshot,
  Thresholds,
} from '../model'
import { contextKey } from './context'
import type { DevtoolsContext, SessionFiles } from './context'
import DevtoolsShell from './DevtoolsShell.vue'
import { defaultPanels } from './panels'
import type { PanelDefinition } from './panels'

export interface MountOptions {
  /** Use an existing session instead of creating one. */
  session?: Session
  /** Limits for the session created here. */
  limits?: Partial<SessionLimits>
  /** Replace the panel list; defaults to `defaultPanels`. */
  panels?: readonly PanelDefinition[]
  /** Overrides for the limits that flag slow or large work; see `DEFAULT_THRESHOLDS`. */
  thresholds?: Partial<Thresholds>
  /**
   * Show this session file, read-only, and nothing else: the adapter is not
   * connected, and the file cannot be closed. For a host that opens files only.
   */
  file?: SessionFile
  /**
   * The host has a bar of its own that shows the connection and dims the
   * screen, as the page of `wear dev` does: the inspector leaves both out.
   */
  hostBar?: boolean
}

export interface DevtoolsHandle {
  unmount(): void
  /** The session the adapter feeds. */
  session: Session
  /** A session file of what the session holds now; app data is left out unless included. */
  save(options?: SaveOptions): SessionFile
  /** Show a session file, read-only, in place of the session until `close`. */
  open(file: SessionFile): void
  /** Return from a session file to the session. */
  close(): void
  /** The session file on show; null while the session is. */
  readonly file: SessionFileInfo | null
  /** Called when a session file is opened or closed. Returns an unsubscribe. */
  onFileChange(listener: (file: SessionFileInfo | null) => void): () => void
}

/**
 * Ask the host for the source positions of console frames, after the entry is
 * drawn and never before: a frame shows as the engine printed it until the
 * host answers. A stack is asked about once; its array identity is what tells
 * a new entry from a known one.
 */
function followFrames(session: Session, adapter: HostAdapter): () => void {
  const asked = new WeakSet<object>()
  const askForFrames = (next: SessionSnapshot): void => {
    const resolve = adapter.resolveFrames?.bind(adapter)
    if (!resolve) {
      return
    }
    for (const entry of next.console.entries) {
      const stack = entry.stack
      if (asked.has(stack) || !pendingFrames(stack)) {
        continue
      }
      asked.add(stack)
      const positions = framePositions(stack)
      const wanted = positions.filter((item): item is FramePosition => item !== null)
      // `undefined` in an answer leaves that frame as printed; a missing
      // answer (a rejection) counts as no source.
      const settle = (answers: readonly (ResolvedFrame | null | undefined)[]): void => {
        let at = 0
        session.resolveStack(
          entry.id,
          stack,
          positions.map(position => {
            if (position === null) {
              return undefined
            }
            const index = at++
            return index < answers.length ? answers[index] : null
          }),
        )
      }
      try {
        resolve(wanted).then(settle, () => settle([]))
      } catch {
        settle([])
      }
    }
  }
  const stop = session.subscribe(askForFrames)
  askForFrames(session.snapshot)
  return stop
}

/**
 * Mount the inspector into `root` and connect it to the app through `adapter`.
 * `root` needs a height (the inspector fills it).
 */
export function mountDevtools(
  root: HTMLElement,
  adapter: HostAdapter,
  options: MountOptions = {},
): DevtoolsHandle {
  const session = options.session ?? createSession({ limits: options.limits })
  const thresholds = resolveThresholds(options.thresholds)
  const panels = options.panels ?? defaultPanels
  const fileOnly = options.file !== undefined

  // The host's scheme as it is now, for a view mounted later (a session file).
  let scheme: ColorScheme | undefined = adapter.colorScheme
  const stopScheme = adapter.onColorSchemeChange?.(next => {
    scheme = next
  })

  const snapshot = shallowRef(session.snapshot)
  const stop = session.subscribe(next => {
    snapshot.value = next
  })
  const stopFrames = followFrames(session, adapter)
  const connection = fileOnly ? undefined : adapter.connect(event => session.push(event))

  let app: App | undefined
  let openFile: { info: SessionFileInfo; stop(): void } | null = null
  const fileListeners = new Set<(file: SessionFileInfo | null) => void>()

  const files = (): SessionFiles => ({
    ...(adapter.saveFile && !openFile
      ? {
          async save(saveOptions) {
            const file = createSessionFile(session, saveOptions)
            const name = sessionFileName(file)
            const answer = await adapter.saveFile?.({ name, text: serializeSessionFile(file) })
            return answer && answer.message ? answer.message : `Saved as ${name}.`
          },
        }
      : {}),
    ...(adapter.openFile
      ? {
          async open() {
            let chosen
            try {
              chosen = await adapter.openFile?.()
            } catch {
              return 'The file could not be read.'
            }
            if (!chosen) {
              return undefined
            }
            const result = parseSessionFile(chosen.text)
            if (!result.ok) {
              return result.message
            }
            show(result.file)
            return undefined
          },
        }
      : {}),
    ...(openFile && !fileOnly ? { close: () => show(null) } : {}),
  })

  const liveContext = (): DevtoolsContext => ({
    session,
    // Mounted again after a file was closed: the host's scheme of now.
    adapter: scheme === adapter.colorScheme ? adapter : { ...adapter, colorScheme: scheme },
    snapshot,
    // An app of another developer-tools protocol may read a command as
    // something else: none is sent, and the banner says why.
    send: command => {
      if (commandsAllowed(session.snapshot)) {
        connection?.send(command)
      }
    },
    ...(connection?.instruct
      ? {
          instruct: (instruction: DisplayInstruction) => {
            if (commandsAllowed(session.snapshot)) {
              connection?.instruct?.(instruction)
            }
          },
        }
      : {}),
    thresholds,
    files: files(),
  })

  // A session file plays back through the playback adapter into a session of
  // its own. It is read-only: no command goes anywhere, and the banner says so.
  const fileContext = (file: SessionFile): { context: DevtoolsContext; stop(): void } => {
    const playback = createPlaybackAdapter(file.events as unknown as readonly DevtoolsEvent[], {
      frames: file.frames,
      colorScheme: scheme,
      openInEditor: adapter.openInEditor,
    })
    const fileAdapter: HostAdapter = {
      ...playback,
      storage: adapter.storage,
      colorScheme: scheme,
      onColorSchemeChange: adapter.onColorSchemeChange,
      openInEditor: adapter.openInEditor ? playback.openInEditor : undefined,
      highlight: undefined,
      onPreviewSelect: undefined,
      saveFile: undefined,
      openFile: adapter.openFile,
    }
    const fileSession = createSession({ limits: options.limits })
    const played = fileAdapter.connect(event => fileSession.push(event))
    const fileSnapshot = shallowRef(fileSession.snapshot)
    const stopSnapshot = fileSession.subscribe(next => {
      fileSnapshot.value = next
    })
    const stopFileFrames = followFrames(fileSession, fileAdapter)
    return {
      context: {
        session: fileSession,
        adapter: fileAdapter,
        snapshot: fileSnapshot,
        send: () => undefined,
        thresholds,
        files: files(),
        file: sessionFileInfo(file),
      },
      stop() {
        stopSnapshot()
        stopFileFrames()
        played.disconnect()
      },
    }
  }

  const render = (context: DevtoolsContext): void => {
    app?.unmount()
    app = createApp(DevtoolsShell, { panels, hostBar: options.hostBar === true })
    app.provide(contextKey, context)
    app.mount(root)
  }

  function show(file: SessionFile | null): void {
    openFile?.stop()
    openFile = null
    if (file) {
      const view = fileContext(file)
      openFile = { info: sessionFileInfo(file), stop: view.stop }
      // The context reads `openFile` for its Close and Save entries.
      render({ ...view.context, files: files() })
    } else {
      render(liveContext())
    }
    const info = openFile?.info ?? null
    for (const listener of Array.from(fileListeners)) {
      listener(info)
    }
  }

  if (options.file) {
    show(options.file)
  } else {
    render(liveContext())
  }

  return {
    session,
    save: saveOptions => createSessionFile(session, saveOptions),
    open: file => show(file),
    close() {
      if (openFile && !fileOnly) {
        show(null)
      }
    },
    get file() {
      return openFile?.info ?? null
    },
    onFileChange(listener) {
      fileListeners.add(listener)
      return () => {
        fileListeners.delete(listener)
      }
    },
    unmount() {
      stop()
      stopFrames()
      stopScheme?.()
      openFile?.stop()
      openFile = null
      fileListeners.clear()
      connection?.disconnect()
      app?.unmount()
      app = undefined
    },
  }
}
