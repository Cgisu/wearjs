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
 * (`render.apply_ms p50=1.3 p95=2.8 n=120`). `at` names the sampling point:
 * `first`, `render200`, `render600` and `end` for the process samples, and `progress` for the summaries
 * and the sample that the recorder repeats while the app is on the front.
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

/**
 * `mem.growth` in kilobytes: `mem.footprint` at `at=render600` minus the value
 * at `at=render200`, the samples the Wear OS recorder takes after those
 * renders. Undefined when either sample is missing.
 */
function memGrowthKb(text) {
  const footprint = at =>
    parsePerfLines(text).find(entry => entry.metric === 'mem.footprint' && entry.fields?.at === at)
      ?.value
  const warm = footprint('render200')
  const later = footprint('render600')
  return warm === undefined || later === undefined ? undefined : later - warm
}

/**
 * `mem.growth` in kilobytes for the watchOS recorder: `mem.dirty` in the
 * `at=progress` sample after 600 round trips minus the one after 200. The
 * footprint is not used, because it leaves out memory that was freed and used
 * again and rises in one step when the system counts it. The count of round
 * trips starts again when the app leaves the front, and so does this. Undefined
 * when either sample is missing.
 */
function watchGrowthKb(text) {
  let samples = new Map()
  let trips
  let growth
  for (const entry of parsePerfLines(text)) {
    if (entry.metric === 'action.roundTrip') {
      if (entry.fields?.at !== 'progress') samples = new Map()
      trips = entry.fields?.at === 'progress' ? entry.fields.n : undefined
    } else if (entry.metric === 'mem.dirty' && entry.fields?.at === 'progress') {
      samples.set(trips, entry.value)
      if (trips === 600 && samples.has(200)) growth = entry.value - samples.get(200)
    }
  }
  return growth
}

/**
 * What the recorder printed during the sequence of taps. The summaries come
 * from the lines the recorder prints when the app leaves the front (`at=end`
 * is on the sample after them) and, when those did not arrive, from the last
 * `at=progress` lines. `source` says which: `end`, `progress` or `none`.
 * `roundTrips` is the count of the summary that is used (0 without one). The
 * `at` field is left out of the summaries; `end` and `progress` hold the
 * values of the process samples with that point.
 */
function parseSequence(text) {
  const entries = parsePerfLines(text)
  const hasEnd = entries.some(entry => entry.fields?.at === 'end')
  const hasProgress = entries.some(entry => entry.fields?.at === 'progress')
  const source = hasEnd ? 'end' : hasProgress ? 'progress' : 'none'
  const point = source === 'progress' ? 'progress' : undefined
  const lastSummary = metric => {
    const found = entries
      .filter(
        entry =>
          entry.metric === metric && entry.fields?.p50 !== undefined && entry.fields.at === point,
      )
      .at(-1)
    if (!found) return undefined
    const fields = { ...found.fields }
    delete fields.at
    return fields
  }
  const sampleAt = at => {
    const values = {}
    for (const entry of entries) {
      if (entry.fields?.at === at && entry.value !== undefined) values[entry.metric] = entry.value
    }
    return values
  }
  const result = {
    source,
    'render.apply': source === 'none' ? undefined : lastSummary('render.apply'),
    'action.roundTrip': source === 'none' ? undefined : lastSummary('action.roundTrip'),
    end: sampleAt('end'),
    progress: sampleAt('progress'),
  }
  result.roundTrips = result['action.roundTrip']?.n ?? 0
  return result
}

/** The round trips of the last `at=progress` summary in the text so far, or 0. */
function progressRoundTrips(text) {
  const last = parsePerfLines(text)
    .filter(
      entry =>
        entry.metric === 'action.roundTrip' &&
        entry.fields?.at === 'progress' &&
        entry.fields.n !== undefined,
    )
    .at(-1)
  return last?.fields.n ?? 0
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

/**
 * The rows of the table of `dumpsys meminfo <package>` and the lines of its
 * App Summary, in kilobytes: `rows` is keyed by the row name (`Native Heap`,
 * `Dalvik Heap`, `Dalvik Other`, `Stack`, `.so mmap`, `.art mmap`, `Unknown`,
 * `TOTAL` and the others) with `pssKb` and `privateDirtyKb`, and, for the two
 * heaps, `heapSizeKb`, `heapAllocKb` and `heapFreeKb`. `summary` has
 * `graphicsKb` and `privateOtherKb` among the lines of the App Summary.
 */
function parseMeminfoRows(text) {
  const rows = {}
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Za-z.][A-Za-z. ]*?)\s+(\d+(?:\s+\d+)+)\s*$/.exec(line)
    if (!match || match[1] in rows) continue
    const numbers = match[2].split(/\s+/).map(Number)
    // Pss, Private Dirty, Private Clean, Swap Dirty, Rss, then Heap Size, Alloc and Free.
    if (numbers.length !== 5 && numbers.length !== 8) continue
    const row = { pssKb: numbers[0], privateDirtyKb: numbers[1] }
    if (numbers.length === 8) {
      row.heapSizeKb = numbers[5]
      row.heapAllocKb = numbers[6]
      row.heapFreeKb = numbers[7]
    }
    rows[match[1]] = row
  }
  const pick = pattern => {
    const found = pattern.exec(text)
    return found ? Number(found[1]) : undefined
  }
  return {
    rows,
    summary: {
      graphicsKb: pick(/Graphics:\s+(\d+)/),
      privateOtherKb: pick(/Private Other:\s+(\d+)/),
    },
  }
}

/**
 * The taps after which the memory is read, from `--samples-at 200,600,1000`:
 * positive whole numbers, ascending, each once. Throws on anything else.
 */
function parseSamplePoints(text) {
  const points = text.split(',').map(part => part.trim())
  const numbers = points.map(part => (/^\d+$/.test(part) ? Number(part) : NaN))
  if (numbers.length === 0 || numbers.some(value => !(value > 0))) {
    throw new Error(`--samples-at takes positive whole numbers separated by commas: "${text}"`)
  }
  return [...new Set(numbers)].sort((a, b) => a - b)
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

/** What the result codes of the profile installer's broadcast mean when the profile is not in place. */
const PROFILE_RESULTS = {
  0: 'the app has no profile installer that answered',
  3: 'this Android version takes no profile',
  4: 'the profile directory is not writable',
  5: 'the profile format is not supported',
  6: 'the app carries no baseline profile',
  7: 'reading or writing the profile failed',
  8: 'the profile could not be parsed',
  9: 'the profile metadata is missing',
}

/**
 * The answer to the broadcast that installs the app's baseline profile:
 * `ok` for a profile that was installed (1) or was there already (2), and the
 * reason otherwise.
 */
function parseProfileBroadcast(text) {
  const result = /Broadcast completed: result=(\d+)/.exec(text)?.[1]
  if (result === undefined) return { ok: false, reason: 'the broadcast gave no result' }
  const code = Number(result)
  if (code === 1 || code === 2) return { ok: true, code }
  return { ok: false, code, reason: PROFILE_RESULTS[code] ?? `result ${code}` }
}

/**
 * How the system compiled an app, from `dumpsys package dexopt`: the filter
 * (`verify`, `speed-profile`) and the reason of the first instruction set
 * under the package's name. Undefined when the package is not listed.
 */
function parseDexopt(text, applicationId) {
  const lines = text.split('\n')
  const from = lines.findIndex(line => line.trim() === `[${applicationId}]`)
  if (from < 0) return undefined
  for (const line of lines.slice(from + 1)) {
    if (/^\s*\[[\w.]+\]\s*$/.test(line)) return undefined
    const status = /\[status=([\w-]+)\](?:\s*\[reason=([\w-]+)\])?/.exec(line)
    if (status) return { filter: status[1], reason: status[2] }
  }
  return undefined
}

module.exports = {
  parseProfileBroadcast,
  parseDexopt,
  percentile,
  summarize,
  parsePerfLines,
  parseSequence,
  memGrowthKb,
  watchGrowthKb,
  progressRoundTrips,
  parseFullyDrawn,
  parseAmStart,
  parseMeminfo,
  parseMeminfoRows,
  parseSamplePoints,
  parseProcStat,
  findTapTarget,
  parseThinningReport,
}
