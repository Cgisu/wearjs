import { createApp, shallowRef } from 'vue'
import type { HostAdapter } from '../host'
import { createSession, resolveThresholds } from '../model'
import type { Session, SessionLimits, Thresholds } from '../model'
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
  const connection = adapter.connect(event => session.push(event))
  const app = createApp(DevtoolsShell, { panels: options.panels ?? defaultPanels })
  app.provide(contextKey, {
    session,
    adapter,
    snapshot,
    send: command => connection.send(command),
    thresholds: resolveThresholds(options.thresholds),
  })
  app.mount(root)
  return {
    session,
    unmount() {
      stop()
      connection.disconnect()
      app.unmount()
    },
  }
}
