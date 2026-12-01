import type { ResolvedFrame, StackFrame } from './types'

/** A position in a script the host is asked about. */
export interface FramePosition {
  file: string
  line: number
  column: number
}

/** Shown on a frame of a served script that the host answered with no source file. */
export const UNMAPPED_FRAME_MESSAGE =
  'This position could not be mapped to a source file. Reload the page after a rebuild.'

/** A frame the host looked at and could not place. */
export const isUnmappedFrame = (frame: StackFrame): boolean =>
  frame.resolved === null && isScriptUrl(frame.file)

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/** A frame that points into a served script rather than a file on disk. */
export const isScriptUrl = (file: string | undefined): boolean =>
  file !== undefined && SCHEME.test(file)

/**
 * The frames a host can still be asked about: they have a script URL with a
 * line and a column and no answer yet. A frame without an answer in either
 * direction stays as the engine printed it.
 */
export const pendingFrames = (stack: readonly StackFrame[]): boolean =>
  stack.some(
    frame =>
      frame.resolved === undefined &&
      isScriptUrl(frame.file) &&
      frame.line !== undefined &&
      frame.column !== undefined,
  )

/** The positions to ask for, one per frame, `null` where a frame has none to ask about. */
export const framePositions = (stack: readonly StackFrame[]): (FramePosition | null)[] =>
  stack.map(frame =>
    frame.resolved === undefined &&
    isScriptUrl(frame.file) &&
    frame.file !== undefined &&
    frame.line !== undefined &&
    frame.column !== undefined
      ? { file: frame.file, line: frame.line, column: frame.column }
      : null,
  )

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
  const place = `${at.file}:${at.line}:${at.column}`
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
  if (isScriptUrl(frame.file)) {
    return undefined
  }
  return {
    file: frame.file,
    line: frame.line,
    column: frame.column ?? 1,
    inProject: true,
  }
}
