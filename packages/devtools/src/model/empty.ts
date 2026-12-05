import type { PanelId } from './panels'
import type { SessionSnapshot } from './types'

/**
 * What an empty panel says: what will appear there and one next step. A step
 * with `refresh` offers the Refresh command (ask the app for a snapshot) as
 * its control.
 */
export interface EmptyState {
  readonly title: string
  readonly step: string
  readonly refresh?: boolean
}

/** Shown by every panel while no app has said hello. */
export const WAITING_STATE: EmptyState = {
  title: 'No wear.js app connected yet.',
  step: 'Start the app with wear dev. If it is already running, ask it to connect.',
  refresh: true,
}

const CONNECTED: Record<PanelId, EmptyState> = {
  tree: {
    title: 'The screen tree appears here after the app renders.',
    step: 'Ask the app for its current screen.',
    refresh: true,
  },
  state: {
    title: 'The app state and named stores appear here.',
    step: 'Ask the app for its state.',
    refresh: true,
  },
  navigation: {
    title: 'The navigation stack appears here once the app shows a screen.',
    step: 'Ask the app for its stack.',
    refresh: true,
  },
  bridge: {
    title: 'Plugin calls appear here, with arguments, results and durations.',
    step: 'Use a feature of the app that calls a plugin, such as haptics or storage.',
  },
  requests: {
    title: 'Fetch calls appear here, with status, timing and refusals by the network policy.',
    step: 'Use a screen of the app that loads data with fetch.',
  },
  console: {
    title: 'Logs and errors from the app appear here.',
    step: 'Call console.log in the app, or use a screen that logs.',
  },
  performance: {
    title: 'Render times, payload sizes and slow calls appear here.',
    step: 'Use the app: every render is measured.',
  },
}

/**
 * The empty state of a panel for a snapshot: the waiting text before the app
 * connects, the panel's own text after. An app that speaks another protocol
 * gets the compatibility message instead: on every panel for the
 * developer-tools protocol, whose events are not read, and on the Tree panel
 * for the render-tree schema, whose tree is not shown. It says nothing about
 * whether the panel has content; each panel decides that.
 */
export function emptyState(
  panel: PanelId,
  snapshot: Pick<SessionSnapshot, 'connection'>,
): EmptyState {
  const { compatibility } = snapshot.connection
  if (!compatibility.ok && (compatibility.protocol === 'devtools' || panel === 'tree')) {
    return {
      title:
        compatibility.protocol === 'devtools'
          ? 'These tools cannot read this app.'
          : 'The screen tree is not shown.',
      step: compatibility.message,
    }
  }
  return snapshot.connection.status === 'connected' ? CONNECTED[panel] : WAITING_STATE
}

/**
 * Whether the tools may send a command to the app: not to an app that speaks
 * another developer-tools protocol.
 */
export const commandsAllowed = (snapshot: Pick<SessionSnapshot, 'connection'>): boolean => {
  const { compatibility } = snapshot.connection
  return compatibility.ok || compatibility.protocol !== 'devtools'
}

/** Whether the render tree is shown: not for an app of another render-tree schema. */
export const treeShown = (snapshot: Pick<SessionSnapshot, 'connection'>): boolean =>
  snapshot.connection.compatibility.ok
