/**
 * The motion hint (`animate: 'value'`) as the preview draws it, with the
 * gates of the shells: a change of a hinted value fades the new value in,
 * except on the first draw, after a change of depth (a push, a pop), on the
 * render that follows an action carrying a control's value, while the
 * screen is dimmed and in the draw where the dimmed state changes. Under
 * reduced motion the style draws no motion at all (css.ts). A change is the
 * payload's value, never the drawn text, so the dimmed placeholder moves
 * nothing.
 */

/** The attribute that carries the payload's value of a node whose hint the preview honours. */
export const MOTION_ATTR = 'data-wear-animate'

/** The class of a value drawn with motion, for one draw. */
export const MOVED_CLASS = 'wear-value-moved'

/**
 * The payload's value of a text or a metric with the motion hint, when the
 * node is followed from one render to the next: every segment of its
 * payload path is a key (`k:<key>`), none an index. Otherwise undefined: the
 * node is drawn without motion.
 */
export const motionValue = (node: unknown, path: string): string | undefined => {
  const n = node as { type?: unknown; animate?: unknown; value?: unknown } | null
  if (
    n === null ||
    typeof n !== 'object' ||
    (n.type !== 'text' && n.type !== 'metric') ||
    n.animate !== 'value' ||
    path.split('.').some(segment => /^\d+$/.test(segment))
  ) {
    return undefined
  }
  return typeof n.value === 'string' ? n.value : String(n.value ?? '')
}

/** A hinted node as drawn: its type and the payload's value. */
export interface MovingValue {
  type: string
  value: string
}

/** One draw as the gates see it: its depth, whether it is dimmed, and the hinted nodes by payload path. */
export interface MotionFrame {
  depth: number
  dimmed: boolean
  values: ReadonlyMap<string, MovingValue>
}

/**
 * The payload paths whose hinted value changed from `before` to `next` and
 * may be drawn with motion. A node of another type at the same path is a
 * replacement, drawn at once. `echo` is true for the render that follows an
 * action carrying a control's value.
 */
export const movedPaths = (
  before: MotionFrame | undefined,
  next: MotionFrame,
  echo: boolean,
): string[] => {
  if (before === undefined || before.depth !== next.depth || echo || before.dimmed || next.dimmed) {
    return []
  }
  const moved: string[] = []
  next.values.forEach((value, path) => {
    const was = before.values.get(path)
    if (was !== undefined && was.type === value.type && was.value !== value.value) {
      moved.push(path)
    }
  })
  return moved
}
