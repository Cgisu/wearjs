import { createApp, shallowRef } from 'vue'
import type { HostAdapter } from '../host'
import {
  commandsAllowed,
  createSession,
  framePositions,
  pendingFrames,
  resolveThresholds,
} from '../model'
import type {
  FramePosition,
  ResolvedFrame,
  Session,
  SessionLimits,
  SessionSnapshot,
  Thresholds,
} from '../model'
import { contextKey } from './context'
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
}

export interface DevtoolsHandle {
  unmount(): void
  session: Session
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
  const snapshot = shallowRef(session.snapshot)
  const stop = session.subscribe(next => {
    snapshot.value = next
  })
  // Console frames are mapped after the entry is drawn, never before: a frame
  // shows as the engine printed it until the host answers. A stack is asked
  // about once; its array identity is what tells a new entry from a known one.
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
      const settle = (answers: readonly (ResolvedFrame | null)[]): void => {
        let at = 0
        session.resolveStack(
          entry.id,
          stack,
          positions.map(position => (position === null ? undefined : (answers[at++] ?? null))),
        )
      }
      try {
        resolve(wanted).then(settle, () => settle([]))
      } catch {
        settle([])
      }
    }
  }
  const stopAsking = session.subscribe(askForFrames)
  askForFrames(session.snapshot)
  const connection = adapter.connect(event => session.push(event))
  const app = createApp(DevtoolsShell, { panels: options.panels ?? defaultPanels })
  app.provide(contextKey, {
    session,
    adapter,
    snapshot,
    // An app of another developer-tools protocol may read a command as
    // something else: none is sent, and the banner says why.
    send: command => {
      if (commandsAllowed(session.snapshot)) {
        connection.send(command)
      }
    },
    thresholds: resolveThresholds(options.thresholds),
  })
  app.mount(root)
  return {
    session,
    unmount() {
      stop()
      stopAsking()
      connection.disconnect()
      app.unmount()
    },
  }
}
