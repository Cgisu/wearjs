/**
 * The sync item of the status bar: a spinner while a `wear sync` task runs,
 * the result of the last one after it, else what the platform states say.
 * Text only, with a codicon; the colours stay the status bar's own.
 */
import { isPlatform, PLATFORMS } from './cli'
import type { Platform } from './cli'
import type { PlatformState } from './platformstate'

/** The task definition the extension gives its tasks (see `tasks.ts`). */
export interface TaskDefinitionLike {
  type: string
  [key: string]: unknown
}

/** A `wear sync` task, started by the extension or from `tasks.json`. */
export const isSyncTask = (definition: TaskDefinitionLike): boolean =>
  definition.type === 'wear' && definition.command === 'sync'

/**
 * The platforms a wear task syncs when it succeeds: `wear sync` all of them,
 * `wear run <platform>` and `wear build <platform>` the one they name (both
 * sync it first). Undefined for a task that syncs nothing.
 */
export const syncedPlatforms = (
  definition: TaskDefinitionLike,
): readonly Platform[] | undefined => {
  if (definition.type !== 'wear' || typeof definition.command !== 'string') {
    return undefined
  }
  if (definition.command === 'sync') {
    return PLATFORMS
  }
  const [verb, platform] = definition.command.split(' ')
  return (verb === 'run' || verb === 'build') && platform !== undefined && isPlatform(platform)
    ? [platform]
    : undefined
}

export interface SyncStatusInput {
  /** A sync task is running. */
  running: boolean
  /** The exit code of the last sync task the extension saw end, if any. */
  lastExitCode?: number
  /** The states of the platforms the project has. */
  platforms: readonly PlatformState[]
}

export interface SyncStatus {
  visible: boolean
  text: string
  tooltip: string
}

const hidden: SyncStatus = { visible: false, text: '', tooltip: '' }

export const syncStatus = (input: SyncStatusInput): SyncStatus => {
  if (input.running) {
    return { visible: true, text: '$(sync~spin) wear: syncing', tooltip: 'wear sync is running.' }
  }
  if (input.lastExitCode !== undefined && input.lastExitCode !== 0) {
    return {
      visible: true,
      text: '$(error) wear: sync failed',
      tooltip: `wear sync exited with code ${input.lastExitCode}; the task's terminal shows why. Click to run it again.`,
    }
  }
  const added = input.platforms.filter(state => state !== 'not-added')
  if (added.length === 0) {
    return hidden
  }
  if (
    added.some(state => state === 'changed' || state === 'cli-changed' || state === 'not-generated')
  ) {
    return {
      visible: true,
      text: '$(sync) wear: needs sync',
      tooltip:
        'A platform project is older than wear.config.json or the CLI. Click to run wear sync.',
    }
  }
  if (added.every(state => state === 'synced')) {
    return { visible: true, text: '$(check) wear: synced', tooltip: 'Click to run wear sync.' }
  }
  return { visible: true, text: '$(sync) wear', tooltip: 'Click to run wear sync.' }
}
