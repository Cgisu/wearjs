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
// Chromium: `at fn (location)`, `at async fn (location)`, `at new Foo (location)`.
const CHROMIUM_NAMED = /^at\s+(?:async\s+)?(.+?)\s+\(.+\)$/
// WebKit and Gecko: `fn@location`, `@location`, `fn/<@location`.
const WEBKIT_NAMED = /^(.*?)@\S+:\d+(?::\d+)?$/

// Rhino (Wear OS): `at app.js:12`, `at app.js:12 (fn)`; lines only, the name after the position.
const RHINO = /^at\s+((?:[A-Za-z]:[\\/])?[^\s():]+):(\d+)(?:\s+\((.*)\))?$/

const functionName = (line: string): string | undefined => {
  const name = (CHROMIUM_NAMED.exec(line) ?? WEBKIT_NAMED.exec(line))?.[1].trim()
  return name === undefined || name === '' || name === '<anonymous>' || name === '<eval>'
    ? undefined
    : name
}

/**
 * Split a stack into lines and pick the file, line, column and function name
 * out of each frame. Reads the Chromium form (`at fn (url:L:C)`, `at url:L:C`),
 * the WebKit and Gecko form (`fn@url:L:C`), the form of QuickJS, which is
 * Chromium's (`at fn (app/app.js:L:C)`) on watchOS and on a Wear OS shell that
 * runs it (`wearos.engine`), and Rhino's on Wear OS (`at app.js:L`,
 * `at app.js:L (fn)`, lines only).
 */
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
    const rhino = RHINO.exec(line)
    if (rhino) {
      const name = rhino[3]?.trim()
      return {
        text: line,
        file: rhino[1],
        line: Number(rhino[2]),
        ...(name === undefined || name === '' ? {} : { fn: name }),
      }
    }
    const match = LOCATION.exec(line)
    if (!match) {
      return { text: line }
    }
    const fn = functionName(line)
    return {
      text: line,
      file: match[1],
      line: Number(match[2]),
      ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
      ...(fn === undefined ? {} : { fn }),
    }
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
