// The driver of a replay: it plays a recording (testing/recorder.js) back
// into the script the watch ran, in a context of the conformance harness
// (src/testing/node-harness.ts). It runs after the shell's bootstrap.js, the
// transport script and trace.js, and before the app script, and it is ES5.
//
// The recording is JSON text in `__replayText`, which the harness defines
// before the app script runs: { header, records, strict }. Each record is an
// entry the watch ran, or a gap. The Date of the script gives each entry the
// clock values it got on the watch, in order; Math.random draws from the
// generator of the header's seed. At each idle turn the replay compares what
// the entry that ran sent out with its record, and asks the harness to make
// the next entry's call. A timer, a request and a plugin call go nowhere:
// their answers are entries of the recording.
//
// The run ends with `conformance.done` and the JSON text of
// { entries, stopped, until, differences }; `until` is the entry a run with
// `until` ended after, null otherwise; a difference is
// { entry, kind, ... } with kind identity, digest, clock, random, error,
// thrown or gap. identity and gap stop the replay, and with `strict` every
// kind does. With `collect` the result also has `collected`: the payload of
// each render the script sent, and the entries of the timers that flushed
// the developer-tools hook (`wear replay --to-scenario` reads both).
;(function (global) {
  'use strict'

  var trace = global.__wearTrace
  var EngineDate = global.Date
  var host = global.__wearHost

  var input = null
  var records = []
  var strict = false
  var collect = false
  var collected = { renders: [], flushes: [] }
  var until = null
  var untilReached = null
  var generator = null

  // The entry that runs, what it did, and the clock values it may read.
  var current = 0
  var clockValues = []
  var clockRead = 0
  var lastClock = 0
  var seen = { ops: [], clock: 0, random: 0, error: false, uncaught: [], posted: false }
  var differences = []
  var compared = 0
  var stopped = null
  var ended = false

  function load() {
    if (input !== null) return
    input = JSON.parse(global.__replayText)
    records = input.records
    strict = input.strict === true
    collect = input.collect === true
    if (typeof input.until === 'number') until = input.until
    generator = trace.seededRandom(input.header.seed | 0)
    lastClock = typeof input.header.startedAt === 'number' ? input.header.startedAt : 0
    enter(0)
  }

  // The clock values of entry `n`, made absolute.
  function enter(n) {
    current = n
    clockValues = []
    clockRead = 0
    seen = { ops: [], clock: 0, random: 0, error: false, uncaught: [], posted: false }
    var record = records[n]
    if (!record || record.gap) return
    var list = record.clock || []
    var value = lastClock
    for (var i = 0; i < list.length; i++) {
      value = i === 0 ? list[0] : value + list[i]
      clockValues.push(value)
    }
  }

  function now() {
    load()
    seen.clock++
    if (clockRead < clockValues.length) lastClock = clockValues[clockRead]
    clockRead++
    return lastClock
  }

  global.Date = trace.virtualDate(EngineDate, now)
  global.Math.random = function random() {
    load()
    seen.random++
    return generator.next()
  }

  /* ---------------------------------------------------------------- */
  /* The hook: errors it publishes                                      */
  /* ---------------------------------------------------------------- */

  var hook = null
  function listen(candidate) {
    if (hook !== null || !candidate || typeof candidate.subscribe !== 'function') return
    hook = candidate
    var before = typeof hook.buffered === 'function' ? hook.buffered() : []
    for (var i = 0; i < before.length; i++)
      if (before[i] && before[i].type === 'error') seen.error = true
    hook.subscribe(function (event) {
      if (event && event.type === 'error') seen.error = true
    })
  }
  var assigned = global.__WEAR_DEVTOOLS__
  Object.defineProperty(global, '__WEAR_DEVTOOLS__', {
    configurable: true,
    enumerable: false,
    get: function () {
      return assigned
    },
    set: function (value) {
      assigned = value
      listen(value)
    },
  })

  /* ---------------------------------------------------------------- */
  /* Comparing an entry with its record                                 */
  /* ---------------------------------------------------------------- */

  // The part of an operation that names what it was; the rest is its digest.
  function identity(op) {
    switch (op[0]) {
      case 'bridge':
      case 'fetch':
        return op.slice(0, 4)
      case 'console':
        return op.slice(0, 2)
      default:
        return op
    }
  }

  function digestOf(op) {
    switch (op[0]) {
      case 'bridge':
      case 'fetch':
        return op[4]
      case 'console':
        return op[2]
      default:
        return undefined
    }
  }

  function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b)
  }

  function note(difference) {
    difference.entry = current
    differences.push(difference)
    if (strict) stopped = current
  }

  // The data of the replay's operation at `index`, for the report.
  function compare() {
    compared++
    var record = records[current]
    // The timer that hands the hook's events to the transport posts them.
    if (
      collect &&
      seen.posted &&
      record.enter &&
      record.enter[0] === '__wearTimerFire' &&
      (record.ops || []).length === 0
    ) {
      collected.flushes.push(current)
    }
    var watch = record.ops || []
    var replay = seen.ops
    var count = Math.max(watch.length, replay.length)
    for (var i = 0; i < count; i++) {
      var a = watch[i]
      var b = replay[i] && replay[i].op
      if (a === undefined || b === undefined || !same(identity(a), identity(b))) {
        differences.push({
          entry: current,
          kind: 'identity',
          index: i,
          watch: a === undefined ? null : a,
          replay: b === undefined ? null : b,
        })
        stopped = current
        return
      }
    }
    for (var j = 0; j < count; j++) {
      if (digestOf(watch[j]) !== digestOf(replay[j].op)) {
        note({ kind: 'digest', op: replay[j].op, data: replay[j].data })
      }
    }
    var reads = (record.clock || []).length
    if (seen.clock !== reads) note({ kind: 'clock', watch: reads, replay: seen.clock })
    if (seen.random !== (record.random || 0)) {
      note({ kind: 'random', watch: record.random || 0, replay: seen.random })
    }
    var flags = record.flags || []
    var flagged = {}
    for (var f = 0; f < flags.length; f++) flagged[flags[f]] = true
    if (flagged.error !== true && seen.error) note({ kind: 'error', watch: false, replay: true })
    if (flagged.error === true && !seen.error) note({ kind: 'error', watch: true, replay: false })
    var threw = seen.uncaught.length > 0
    var watchThrew = flagged.thrown === true
    if (watchThrew !== threw) {
      note({ kind: 'thrown', watch: watchThrew, replay: threw, message: seen.uncaught[0] })
    }
  }

  function finish() {
    if (ended) return
    ended = true
    var result = {
      entries: compared,
      stopped: stopped,
      until: untilReached,
      differences: differences,
    }
    if (collect) result.collected = collected
    host('conformance.done', JSON.stringify(result))
  }

  /* ---------------------------------------------------------------- */
  /* The harness protocol                                               */
  /* ---------------------------------------------------------------- */

  global.__conformanceHost = function (op, a, b, c, d) {
    load()
    if (op === 'conformance.error' || op === 'conformance.rejection') {
      seen.uncaught.push(String(a).split('\n')[0])
      return
    }
    if (op === 'devchannel.post') seen.posted = true
    var noted = trace.operation(op, a, b, c, d)
    if (noted !== null) {
      // The text an output carried, for the report of a differing digest.
      seen.ops.push({ op: noted, data: op === 'bridge' ? d : op === 'console' ? a : undefined })
      if (collect && op === 'bridge' && b === 'Ui' && c === 'render') {
        collected.renders.push({ entry: current, id: a, data: d })
      }
    }
  }

  // The replay stops where records did not arrive.
  function stopAtGap(record) {
    differences.push({
      entry: record.gap[0],
      kind: 'gap',
      from: record.gap[0],
      to: record.gap[1],
    })
    stopped = record.gap[0]
    finish()
  }

  global.__conformanceIdle = function () {
    load()
    if (ended) return
    if (current < records.length) {
      // Entry 0, the app script, has run before the replay reads its record.
      if (records[current].gap) return stopAtGap(records[current])
      compare()
    }
    if (stopped !== null) {
      finish()
      return
    }
    var next = current + 1
    if (next >= records.length) {
      finish()
      return
    }
    if (until !== null && current >= until) {
      untilReached = current
      finish()
      return
    }
    var record = records[next]
    if (record.gap) return stopAtGap(record)
    enter(next)
    var enterArgs = record.enter || []
    switch (enterArgs.length) {
      case 1:
        return host('conformance.call', enterArgs[0])
      case 2:
        return host('conformance.call', enterArgs[0], enterArgs[1])
      case 3:
        return host('conformance.call', enterArgs[0], enterArgs[1], enterArgs[2])
      case 4:
        return host('conformance.call', enterArgs[0], enterArgs[1], enterArgs[2], enterArgs[3])
      default:
        return host(
          'conformance.call',
          enterArgs[0],
          enterArgs[1],
          enterArgs[2],
          enterArgs[3],
          enterArgs[4],
        )
    }
  }
})(globalThis)
