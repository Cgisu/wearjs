'use strict'
// Parsers for what the measure scripts read: the lines of the measure build,
// the platform's launch and memory reports, and the processor time of a
// process. Pure functions on text, so a spec can run them on sample output.

/** The nearest-rank percentile (0 < fraction <= 1) of a list of numbers. */
function percentile(values, fraction) {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)]
}

/** Median, 95th percentile, extremes and count of a list of numbers. */
function summarize(values) {
  if (values.length === 0) return { n: 0 }
  return {
    n: values.length,
    min: Math.min(...values),
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    max: Math.max(...values),
  }
}

/**
 * The `[wear perf]` lines of a log: `{ metric, unit, value }` for a single
 * value (`start.cold_ms=812`), `{ metric, unit, fields }` for a summary
 * (`render.apply_ms p50=1.3 p95=2.8 n=120`). `at` names the sampling point.
 */
function parsePerfLines(text) {
  const entries = []
  for (const line of text.split('\n')) {
    const at = line.indexOf('[wear perf] ')
    if (at < 0) continue
    const tokens = line
      .slice(at + '[wear perf] '.length)
      .trim()
      .split(/\s+/)
    const head = /^([A-Za-z.]+)_(ms|kb)(?:=(\d+(?:\.\d+)?))?$/.exec(tokens[0] ?? '')
    if (!head) continue
    const entry = { metric: head[1], unit: head[2] }
    if (head[3] !== undefined) entry.value = Number(head[3])
    const fields = {}
    for (const token of tokens.slice(1)) {
      const pair = /^(\w+)=(\w+(?:\.\w+)?)$/.exec(token)
      if (pair) fields[pair[1]] = /^\d+(\.\d+)?$/.test(pair[2]) ? Number(pair[2]) : pair[2]
    }
    if (Object.keys(fields).length > 0) entry.fields = fields
    entries.push(entry)
  }
  return entries
}

/** The milliseconds of the last "Fully drawn <component>: +1s234ms" line, or undefined. */
function parseFullyDrawn(text) {
  let found
  for (const match of text.matchAll(/Fully drawn \S+: \+(?:(\d+)s)?(\d+)ms/g)) {
    found = Number(match[1] ?? 0) * 1000 + Number(match[2])
  }
  return found
}

/** `TotalTime`, `WaitTime` and `ThisTime` of `am start -W`, in milliseconds. */
function parseAmStart(text) {
  const result = {}
  for (const [name, key] of [
    ['TotalTime', 'totalMs'],
    ['WaitTime', 'waitMs'],
    ['ThisTime', 'thisMs'],
  ]) {
    const match = new RegExp(`${name}:\\s*(\\d+)`).exec(text)
    if (match) result[key] = Number(match[1])
  }
  return result
}

/** Total PSS, Java heap and native heap, in kilobytes, from `dumpsys meminfo <package>`. */
function parseMeminfo(text) {
  const pick = pattern => {
    const match = pattern.exec(text)
    return match ? Number(match[1]) : undefined
  }
  return {
    totalPssKb: pick(/TOTAL PSS:\s+(\d+)/) ?? pick(/^\s*TOTAL\s+(\d+)/m),
    javaHeapKb: pick(/Java Heap:\s+(\d+)/),
    nativeHeapKb: pick(/Native Heap:\s+(\d+)/),
  }
}

/** The user plus system CPU time, in milliseconds, of the line of `/proc/<pid>/stat`. */
function parseProcStat(text, ticksPerSecond = 100) {
  const rest = text
    .slice(text.lastIndexOf(')') + 1)
    .trim()
    .split(/\s+/)
  // After the command name: state is field 3, utime field 14, stime field 15.
  const utime = Number(rest[11])
  const stime = Number(rest[12])
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return undefined
  return Math.round(((utime + stime) * 1000) / ticksPerSecond)
}

/** The bounds `[x1, y1, x2, y2]` of the first clickable node whose text or description is `label`. */
function findTapTarget(nodes, label) {
  const node = nodes.find(entry => entry.text === label || entry.desc === label)
  if (!node) return undefined
  const [x1, y1, x2, y2] = node.bounds
  return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) }
}

/**
 * The `App size: <n> <unit> compressed, <n> <unit> uncompressed` lines of an
 * app-thinning size report, in bytes, in the order the report lists them.
 */
function parseThinningReport(text) {
  const units = { KB: 1000, MB: 1000 * 1000, GB: 1000 * 1000 * 1000 }
  const bytes = (amount, unit) => Math.round(Number(amount) * (units[unit] ?? 1))
  return [
    ...text.matchAll(
      /^App size: ([\d.]+) (KB|MB|GB) compressed, ([\d.]+) (KB|MB|GB) uncompressed/gm,
    ),
  ].map(match => ({
    compressedBytes: bytes(match[1], match[2]),
    uncompressedBytes: bytes(match[3], match[4]),
  }))
}

module.exports = {
  percentile,
  summarize,
  parsePerfLines,
  parseFullyDrawn,
  parseAmStart,
  parseMeminfo,
  parseProcStat,
  findTapTarget,
  parseThinningReport,
}
