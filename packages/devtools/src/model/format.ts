import type { StackFrame } from './types'

/** Describe an action outcome in words. */
export function describeOutcome(outcome: string): string {
  switch (outcome) {
    case 'handled':
      return 'Handled'
    case 'back':
      return 'Went back'
    case 'dropped-stale':
      return 'Dropped: the render it came from is gone'
    case 'dropped-screen':
      return 'Dropped: the screen is no longer on top'
    case 'unknown-handler':
      return 'No handler with this id'
    case 'error':
      return 'The handler threw'
    default:
      return outcome
  }
}

// `file:line:column` at the end of a frame, optionally closed by a parenthesis:
// `at fn (app.js:12:5)`, `at app.js:12`, `fn@app.js:12:5`.
const LOCATION = /((?:[A-Za-z]:[\\/])?[^\s()@]+?):(\d+)(?::(\d+))?\)?\s*$/

/** Split a stack into lines and pick the file, line and column out of each frame. */
export function parseStack(stack: string | undefined, headline?: string): StackFrame[] {
  if (!stack) {
    return []
  }
  const lines = stack
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line !== '')
  if (headline !== undefined && lines[0] === headline) {
    lines.shift()
  }
  return lines.map(line => {
    const match = LOCATION.exec(line)
    return match
      ? {
          text: line,
          file: match[1],
          line: Number(match[2]),
          ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
        }
      : { text: line }
  })
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0')

/** `HH:MM:SS.mmm` in local time. */
export function formatTime(at: number): string {
  const d = new Date(at)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} kB`
}

/** A compact one-line rendering of any JSON value for tables. */
export function formatValue(value: unknown, limit = 120): string {
  let out: string
  if (typeof value === 'string') {
    out = JSON.stringify(value)
  } else if (value === undefined) {
    out = 'undefined'
  } else {
    try {
      out = JSON.stringify(value) ?? String(value)
    } catch {
      out = String(value)
    }
  }
  return out.length > limit ? `${out.slice(0, limit - 1)}…` : out
}
