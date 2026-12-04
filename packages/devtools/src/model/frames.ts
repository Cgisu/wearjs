import type { SessionFrame } from './session-file'
import type { ResolvedFrame, StackFrame } from './types'

/** A position in a script the host is asked about. */
export interface FramePosition {
  file: string
  line: number
  /** Absent for an engine that prints lines only. */
  column?: number
}

/** Shown on a frame of a served script that the host answered with no source file. */
export const UNMAPPED_FRAME_MESSAGE =
  'This position could not be mapped to a source file. Reload the page after a rebuild.'

/** Shown on a frame of a device's script that the host answered with no source file. */
export const UNMAPPED_DEVICE_FRAME_MESSAGE =
  'This position could not be mapped to a source file. The app runs a script this server did not build, or one it no longer keeps.'

/** The message for a frame the host could not place. */
export const unmappedMessage = (frame: StackFrame): string =>
  isScriptUrl(frame.file) ? UNMAPPED_FRAME_MESSAGE : UNMAPPED_DEVICE_FRAME_MESSAGE

/** A frame the host looked at and could not place. */
export const isUnmappedFrame = (frame: StackFrame): boolean =>
  frame.resolved === null && isServedScript(frame.file)

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/** A frame that points into a served script rather than a file on disk. */
export const isScriptUrl = (file: string | undefined): boolean =>
  file !== undefined && SCHEME.test(file)

/**
 * The names under which the watch shells run the app's script: `app.js`
 * (watchOS, and Wear OS after a reload) and `app/app.js` (the Wear OS asset).
 * A frame with one of them is in a script the dev server may have built.
 */
export const isDeviceScript = (file: string | undefined): boolean =>
  file === 'app.js' || file === 'app/app.js'

/** A frame in a script a host can be asked about: a served URL, or an app's script on a device. */
export const isServedScript = (file: string | undefined): boolean =>
  isScriptUrl(file) || isDeviceScript(file)

/** The position of a frame a host can be asked about; a URL needs a column, a device's script does not. */
const askable = (frame: StackFrame): FramePosition | null =>
  frame.resolved === undefined &&
  frame.file !== undefined &&
  frame.line !== undefined &&
  (isDeviceScript(frame.file) || (isScriptUrl(frame.file) && frame.column !== undefined))
    ? {
        file: frame.file,
        line: frame.line,
        ...(frame.column === undefined ? {} : { column: frame.column }),
      }
    : null

/**
 * The frames a host can still be asked about: they have a script URL with a
 * line and a column, or the name of a device's script with a line, and no
 * answer yet. A frame without an answer in either direction stays as the
 * engine printed it.
 */
export const pendingFrames = (stack: readonly StackFrame[]): boolean =>
  stack.some(frame => askable(frame) !== null)

/** The positions to ask for, one per frame, `null` where a frame has none to ask about. */
export const framePositions = (stack: readonly StackFrame[]): (FramePosition | null)[] =>
  stack.map(askable)

/**
 * A frame inside the runtime or a package: mapped to a library, or without any
 * location at all (`at new Promise (<anonymous>)`, `at native`). A frame the
 * host could not map stays visible, because it may be the developer's own.
 */
export const isLibraryFrame = (frame: StackFrame): boolean =>
  frame.resolved === undefined || frame.resolved === null
    ? frame.file === undefined
    : !frame.resolved.inProject

export interface FrameGroups {
  /** The developer's frames and the ones that could not be mapped, in stack order. */
  readonly shown: readonly StackFrame[]
  /** Frames of the runtime and of packages, in stack order; collapsed in the panel. */
  readonly library: readonly StackFrame[]
}

/**
 * Split a stack for display. Until any frame has been mapped everything is
 * shown, so a host that cannot map (a device session) looks as it always did.
 */
export function groupFrames(stack: readonly StackFrame[]): FrameGroups {
  if (!stack.some(frame => frame.resolved)) {
    return { shown: stack, library: [] }
  }
  return {
    shown: stack.filter(frame => !isLibraryFrame(frame)),
    library: stack.filter(isLibraryFrame),
  }
}

/** The first frame of the developer's own source, for the summary line of an entry. */
export const summaryFrame = (stack: readonly StackFrame[]): StackFrame | undefined =>
  stack.find(frame => frame.resolved?.inProject === true)

/** `onTap (app/app.js:12:5)`, or `app/app.js:12:5` when no name is known; the engine's text otherwise. */
export function describeFrame(frame: StackFrame): string {
  const at = frame.resolved
  if (!at) {
    return frame.text
  }
  const place = `${at.file}:${at.line}${at.column === undefined ? '' : `:${at.column}`}`
  const name = frame.fn ?? at.name
  return name === undefined ? place : `${name} (${place})`
}

/** What a click on the frame opens: a project file from a host's answer, or a plain file of the engine's text. */
export function openTarget(frame: StackFrame): ResolvedFrame | undefined {
  if (frame.resolved) {
    return frame.resolved.inProject ? frame.resolved : undefined
  }
  if (frame.resolved === null || frame.file === undefined || frame.line === undefined) {
    return undefined
  }
  if (isServedScript(frame.file)) {
    return undefined
  }
  return {
    file: frame.file,
    line: frame.line,
    ...(frame.column === undefined ? {} : { column: frame.column }),
    inProject: true,
  }
}

/** One key per position: file, line and column (empty for none). */
export const positionKey = (position: FramePosition): string =>
  `${position.file}\n${position.line}\n${position.column ?? ''}`

/**
 * Answers for positions from a saved session's table, one per position: the
 * saved answer, or `undefined` for a position the session never had an answer
 * for, which then stays as the engine printed it.
 */
export function frameAnswers(
  frames: readonly SessionFrame[],
): (positions: readonly FramePosition[]) => (ResolvedFrame | null | undefined)[] {
  const byPosition = new Map(frames.map(frame => [positionKey(frame), frame.resolved]))
  return positions => positions.map(position => byPosition.get(positionKey(position)))
}
