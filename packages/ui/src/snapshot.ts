import { utf8Length } from '@wearjs/core'

/** The window `restore: true` uses, in seconds. */
export const DEFAULT_RESTORE_SECONDS = 600
/** The largest snapshot the runtime saves, in bytes of UTF-8. */
export const MAX_SNAPSHOT_BYTES = 256 * 1024
/** The version of the saved snapshot's layout. */
const SNAPSHOT_VERSION = 1

/** `restore` as an option object. */
export interface RestoreOptions {
  /** How long after the app was left a relaunch still returns to it. Default 600. */
  maxAgeSeconds?: number
}

/** One saved entry of the navigation stack. */
export interface SavedFrame {
  screenId: string
  params: Record<string, unknown>
}

/** A snapshot that fits the app: the state to apply and the stack to return to. */
export interface RestoredApp {
  state: Record<string, unknown>
  stack: SavedFrame[]
  /** The snapshot was saved while the screen was dimmed. */
  dimmed: boolean
}

/** Whether a value is a plain JSON object (not null, not an array). */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether `key` is an own property of `object`. */
export const has = (object: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(object, key)

/** Reads and clears a global a shell set for one start. */
export function takeGlobal(name: '__WEAR_RESTORE__' | '__WEAR_OPEN__'): unknown {
  const holder = globalThis as Record<string, unknown>
  const value = holder[name]
  delete holder[name]
  return value
}

/**
 * The window of the `restore` option in seconds, or `undefined` when the app
 * does not restore. Throws when `maxAgeSeconds` is not a positive number.
 */
export function restoreWindow(restore: boolean | RestoreOptions | undefined): number | undefined {
  if (!restore) {
    return undefined
  }
  const seconds =
    restore === true || restore.maxAgeSeconds === undefined
      ? DEFAULT_RESTORE_SECONDS
      : restore.maxAgeSeconds
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('restore.maxAgeSeconds must be a positive number')
  }
  return seconds
}

/** The snapshot a shell left in `__WEAR_RESTORE__`. The global is cleared: it is good for one start. */
export function takeSnapshot(): unknown {
  return takeGlobal('__WEAR_RESTORE__')
}

/**
 * Read a snapshot against the app: `undefined` unless it has this layout and
 * every screen on its stack exists in `screens`, with `home` at the bottom.
 * The state is the initial state with the saved value for each key it has.
 */
export function readSnapshot(
  snapshot: unknown,
  screens: Record<string, unknown>,
  initial: Record<string, unknown>,
): RestoredApp | undefined {
  if (!isRecord(snapshot) || snapshot.v !== SNAPSHOT_VERSION) {
    return undefined
  }
  const frames = snapshot.stack
  if (!isRecord(snapshot.state) || !Array.isArray(frames) || frames.length === 0) {
    return undefined
  }
  const stack: SavedFrame[] = []
  for (const frame of frames) {
    if (
      !isRecord(frame) ||
      typeof frame.screenId !== 'string' ||
      !has(screens, frame.screenId) ||
      (frame.params !== undefined && !isRecord(frame.params))
    ) {
      return undefined
    }
    stack.push({
      screenId: frame.screenId,
      params: (frame.params as Record<string, unknown> | undefined) ?? {},
    })
  }
  if (stack[0].screenId !== 'home') {
    return undefined
  }
  const saved = snapshot.state
  const state: Record<string, unknown> = {}
  for (const key of Object.keys(initial)) {
    if (has(saved, key)) {
      state[key] = saved[key]
    }
  }
  return { state, stack, dimmed: snapshot.dimmed === true }
}

/**
 * The text of a snapshot of `state` and `stack`. Throws when the state cannot
 * be serialized or the text is larger than {@link MAX_SNAPSHOT_BYTES}.
 */
export function encodeSnapshot(
  state: unknown,
  stack: readonly SavedFrame[],
  maxAgeSeconds: number,
  dimmed = false,
): string {
  const text = JSON.stringify({
    v: SNAPSHOT_VERSION,
    state,
    stack: stack.map(frame => ({ screenId: frame.screenId, params: frame.params })),
    maxAgeSeconds,
    // Only when set, so a snapshot saved with the screen on keeps its layout.
    ...(dimmed ? { dimmed: true } : {}),
  })
  if (utf8Length(text) > MAX_SNAPSHOT_BYTES) {
    throw new Error(
      `the app state and navigation stack take more than ${MAX_SNAPSHOT_BYTES / 1024} kB`,
    )
  }
  // The shell hands the text back as a string value (__wearRestore), so it
  // is kept exactly as JSON.stringify wrote it.
  return text
}
