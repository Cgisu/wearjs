import type { RunResult } from './devices'

export type JsonOutput = { ok: true; value: unknown } | { ok: false; message: string }

const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? ''

const parse = (text: string): { value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return undefined
  }
}

/**
 * The JSON a `wear … --json` command printed, at any exit code: `wear doctor`
 * exits 1 when it has a problem finding, and `wear sync --check` when the
 * bundle has an error, which is when their output matters. When stdout holds
 * more than the JSON, its last line is tried. A CLI that cannot start, and
 * output that is not JSON, each give one message.
 */
export const readJsonOutput = (result: RunResult, label: string): JsonOutput => {
  if (result.error !== undefined && result.error.startsWith('timed out')) {
    return { ok: false, message: `${label} ${result.error}.` }
  }
  if (result.error !== undefined) {
    return {
      ok: false,
      message: `Could not start the wear CLI (${result.error}). Install @wearjs/cli in the project or set wearjs.cliCommand.`,
    }
  }
  const lines = result.stdout.trim().split(/\r?\n/)
  const parsed = parse(result.stdout.trim()) ?? parse(lines[lines.length - 1] ?? '')
  if (parsed) {
    return { ok: true, value: parsed.value }
  }
  if (result.code !== 0) {
    const detail = firstLine(result.stderr)
    return {
      ok: false,
      message: `${label} exited with code ${String(result.code)}${detail ? `: ${detail}` : ''}`,
    }
  }
  return { ok: false, message: `${label} printed output that is not valid JSON.` }
}
