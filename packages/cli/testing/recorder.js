// The recorder of a development script. The dev server puts it, after
// trace.js, in front of the app's lowered text when it records a device
// session (the recording form of a build); it runs after the shell's
// bootstrap.js and the transport script and before any app code. Without
// the developer-tools transport it does nothing.
//
// It keeps what the shell sends into the script, as entries: an entry begins
// when the shell calls a global of the script and ends when the next one
// begins, so the promise jobs a shell drains after a call belong to the
// entry that queued them. Entry 0 is the evaluation of the app script. Each
// entry keeps its call and arguments, every value the clock gave, the number
// of Math.random draws, and every operation it sent through __wearHost, as an
// identity and a digest (trace.js), and flags: `error` when the hook
// published an error event, `thrown` when the call threw, `redacted` when an
// answer was withheld, `zone` when the time zone's offset changed. It posts the records as developer-tools
// events, { type: 'record', at, seq, text }, through the transport; a long
// record goes in parts (part, of). It starts no timer of its own.
//
// A harness that plays the shell runs code of its own in the same context
// between entries (conformance/ and wear test): it calls pause() at each of
// its turns, and until the next entry begins the recorder notes nothing and
// Date and Math.random are the ones it found.
//
// It is ES5 so that it runs unchanged in QuickJS, in Rhino and in Node.
;(function (global) {
  'use strict'

  var transport = global.__wearDevtoolsTransport
  if (typeof transport !== 'object' || transport === null || typeof transport.post !== 'function') {
    return
  }
  var trace = global.__wearTrace
  if (trace === undefined || global.__wearRecorder !== undefined) return

  var EngineDate = global.Date
  var engineRandom = global.Math.random
  var host = global.__wearHost

  // Characters of a record's text in one part; the text is ASCII, so a part
  // is at most twice as long once it is written as a JSON string.
  var PART = 16000
  // Characters of one post, below the 48 KB of a console transport line.
  var BATCH = 40000
  // A post is made at the start of an entry once this many characters wait,
  // or once this long has passed since the last post.
  var HOLD = 16000
  var EVERY_MS = 250

  // The calls of the shell that begin an entry.
  var ENTRIES = [
    '__wearTimerFire',
    '__wearFetchDone',
    '__wearNativeResponse',
    '__wearNativeEvent',
    '__wearDevtoolsCommand',
  ]

  var realNow = function () {
    return EngineDate.now()
  }

  var seed = Math.floor(engineRandom() * 4294967296) | 0
  var generator = trace.seededRandom(seed)
  var zone = new EngineDate().getTimezoneOffset()
  var entry = null
  var paused = false
  var count = 0
  var seq = 0
  var lastRead = 0
  var pending = []
  var pendingSize = 0
  var lastPost = realNow()
  var redactedIds = {}
  var hook = null

  // `wear dev --record --redact <name>`: the server puts the names in front of
  // this file as __wearRecordRedact. A plugin of that name has the data of its
  // answers and events withheld, and a host of that name has the body of its
  // responses withheld, as an answer to a call with `redact` is.
  var redactPlugins = {}
  var redactHosts = {}
  var redactList = global.__wearRecordRedact
  if (redactList !== undefined) {
    for (var r = 0; r < redactList.length; r++) {
      redactPlugins[String(redactList[r])] = true
      redactHosts[String(redactList[r]).toLowerCase()] = true
    }
    delete global.__wearRecordRedact
  }
  var redactedFetches = {}

  function has(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key)
  }

  // The host of an absolute URL, lower case; an empty text for anything else.
  function hostOf(url) {
    var found = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)/i.exec(String(url))
    return found === null ? '' : found[1].toLowerCase()
  }

  /* ---------------------------------------------------------------- */
  /* Records and posts                                                  */
  /* ---------------------------------------------------------------- */

  function push(event) {
    var text = JSON.stringify(event)
    pending.push(text)
    pendingSize += text.length
  }

  // Queues one record: in one event, or in parts when it is long.
  function queue(record) {
    var text = trace.ascii(JSON.stringify(record))
    var at = realNow()
    var id = seq++
    if (text.length <= PART) {
      push({ type: 'record', at: at, seq: id, text: text })
      return
    }
    var of = Math.ceil(text.length / PART)
    for (var part = 0; part < of; part++) {
      push({
        type: 'record',
        at: at,
        seq: id,
        part: part,
        of: of,
        text: text.slice(part * PART, (part + 1) * PART),
      })
    }
  }

  // A batch goes to `sink` when one is given, otherwise to the transport.
  function send(batch, sink) {
    var json = '[' + batch.join(',') + ']'
    if (sink !== undefined) {
      sink(json)
      return
    }
    var current = global.__wearDevtoolsTransport
    if (current && typeof current.post === 'function') current.post(json)
  }

  // Posts what waits when `force` is set, when enough waits, or when the
  // last post is long enough ago.
  function post(force, sink) {
    if (pending.length === 0) return
    var at = realNow()
    if (!force && at - lastPost < EVERY_MS && pendingSize <= HOLD) return
    lastPost = at
    var batch = []
    var size = 2
    for (var i = 0; i < pending.length; i++) {
      if (batch.length > 0 && size + pending[i].length + 1 > BATCH) {
        send(batch, sink)
        batch = []
        size = 2
      }
      batch.push(pending[i])
      size += pending[i].length + 1
    }
    if (batch.length > 0) send(batch, sink)
    pending = []
    pendingSize = 0
  }

  function flag(name) {
    if (entry === null || paused) return
    for (var i = 0; i < entry.flags.length; i++) if (entry.flags[i] === name) return
    entry.flags.push(name)
  }

  // Ends the entry that runs and queues its record.
  function finish() {
    if (entry === null) return
    var record = { n: entry.n }
    if (entry.enter !== undefined) record.enter = entry.enter
    record.clock = entry.clock
    record.random = entry.random
    record.ops = entry.ops
    if (entry.flags.length > 0) record.flags = entry.flags
    entry = null
    queue(record)
  }

  function begin(enter) {
    finish()
    entry = { n: count++, clock: [], random: 0, ops: [], flags: [] }
    if (enter !== undefined) entry.enter = enter
    var offset = new EngineDate().getTimezoneOffset()
    if (offset !== zone) {
      zone = offset
      flag('zone')
    }
  }

  /* ---------------------------------------------------------------- */
  /* What the developer-tools hook says                                 */
  /* ---------------------------------------------------------------- */

  function note(event) {
    if (event === null || typeof event !== 'object') return
    if (
      event.type === 'bridge' &&
      event.phase === 'request' &&
      event.redacted === true &&
      typeof event.callbackId === 'string'
    ) {
      redactedIds[event.callbackId] = true
    } else if (event.type === 'error') {
      flag('error')
    }
  }

  // @wearjs/core assigns the hook while the app script loads (entry 0), before
  // its first event; the recorder subscribes as it is assigned.
  function listen(candidate) {
    if (hook !== null || !candidate || typeof candidate.subscribe !== 'function') return
    hook = candidate
    var before = typeof hook.buffered === 'function' ? hook.buffered() : []
    for (var i = 0; i < before.length; i++) note(before[i])
    hook.subscribe(note)
  }

  function watchHook() {
    var current = global.__WEAR_DEVTOOLS__
    Object.defineProperty(global, '__WEAR_DEVTOOLS__', {
      configurable: true,
      enumerable: false,
      get: function () {
        return current
      },
      set: function (value) {
        current = value
        listen(value)
      },
    })
    listen(current)
  }

  /* ---------------------------------------------------------------- */
  /* Withheld answers                                                   */
  /* ---------------------------------------------------------------- */

  // A value of the same shape: keys kept, every string "[redacted]", every
  // number 0, booleans and null kept.
  function shape(value) {
    if (typeof value === 'string') return '[redacted]'
    if (typeof value === 'number') return 0
    if (value === null || typeof value !== 'object') return value
    var out
    if (Object.prototype.toString.call(value) === '[object Array]') {
      out = []
      for (var i = 0; i < value.length; i++) out.push(shape(value[i]))
      return out
    }
    out = {}
    for (var key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = shape(value[key])
    }
    return out
  }

  function withheld(json) {
    try {
      return JSON.stringify(shape(JSON.parse(json)))
      // eslint-disable-next-line no-unused-vars -- ES5 has no catch without a name
    } catch (notJson) {
      return JSON.stringify('[redacted]')
    }
  }

  /* ---------------------------------------------------------------- */
  /* Entries                                                            */
  /* ---------------------------------------------------------------- */

  function enterEntry(name, args) {
    paused = false
    var enter = [name]
    var redacted = false
    // The argument whose data is withheld: the data of an answer to a call
    // that is redacted, of an event of a redacted plugin, or the body of a
    // response from a redacted host.
    var withhold = -1
    if (name === '__wearNativeResponse' && has(redactedIds, args[0])) {
      withhold = 1
      delete redactedIds[args[0]]
    } else if (name === '__wearNativeEvent' && has(redactPlugins, String(args[0]))) {
      withhold = 2
    } else if (name === '__wearFetchDone' && has(redactedFetches, String(args[0]))) {
      withhold = 2
      delete redactedFetches[String(args[0])]
    }
    for (var i = 0; i < args.length; i++) {
      var value = args[i]
      if (i === withhold && typeof value === 'string') {
        value = withheld(value)
        redacted = true
      }
      enter.push(trace.encode(value))
    }
    // What the app is told when it leaves the front: `inactive`, which a
    // development reload sends to the script it replaces, and `background`.
    // What waited is posted before the entry that carries it begins.
    var background =
      name === '__wearNativeEvent' &&
      args[0] === 'Ui' &&
      args[1] === 'lifecycle' &&
      typeof args[2] === 'string' &&
      (args[2].indexOf('"background"') >= 0 || args[2].indexOf('"inactive"') >= 0)
    begin(enter)
    if (redacted) flag('redacted')
    post(background)
  }

  function wrap(name, fn) {
    return function () {
      var args = []
      for (var i = 0; i < arguments.length; i++) args.push(arguments[i])
      enterEntry(name, args)
      try {
        return fn.apply(this, arguments)
      } catch (error) {
        // The shell reports what the call threw; the record says it threw.
        flag('thrown')
        throw error
      }
    }
  }

  // Each shell looks the global up by name at every call, so an accessor
  // works for the globals @wearjs/core assigns later as well.
  function intercept(name) {
    var wrapper
    var set = function (value) {
      wrapper = typeof value === 'function' ? wrap(name, value) : value
    }
    set(global[name])
    Object.defineProperty(global, name, {
      configurable: true,
      enumerable: false,
      get: function () {
        return wrapper
      },
      set: set,
    })
  }

  /* ---------------------------------------------------------------- */
  /* Installation                                                       */
  /* ---------------------------------------------------------------- */

  // The clock: every value it gives is kept, the first of an entry whole and
  // the others as the difference from the one before.
  var recordedNow = function () {
    var value = EngineDate.now()
    if (entry !== null && !paused) {
      entry.clock.push(entry.clock.length === 0 ? value : value - lastRead)
      lastRead = value
    }
    return value
  }

  var platform = String(global.WEAR_PLATFORM)
  // The stage 1 form of the script (no ES5 lowering) is what the QuickJS shell
  // of Wear OS loads; the lowered form goes to watchOS, which runs QuickJS,
  // and to a Rhino shell, which the platform tells apart.
  var stage1Form = global.__wearRecordForm === 'stage1'
  var header = {
    format: 1,
    platform: platform,
    engine: stage1Form || platform === 'watchos' ? 'quickjs' : 'rhino',
    bundleId: typeof global.__WEAR_BUNDLE_ID__ === 'string' ? global.__WEAR_BUNDLE_ID__ : null,
    startedAt: realNow(),
    zone: zone,
    seed: seed,
    restore: global.__WEAR_RESTORE__ === undefined ? null : global.__WEAR_RESTORE__,
  }
  // The open request the shell offered before the app ran, as its JSON text.
  var offered = global.__WEAR_OPEN__
  if (typeof offered === 'string') header.open = offered
  else if (offered !== undefined && offered !== null) header.open = JSON.stringify(offered)
  if (stage1Form) header.form = 'stage1'
  queue(header)
  post(true)

  global.Date = trace.virtualDate(EngineDate, recordedNow)
  global.Math.random = function random() {
    if (paused) return engineRandom()
    if (entry !== null) entry.random++
    return generator.next()
  }
  global.__wearHost = function (op, a, b, c, d, e) {
    if (entry !== null && !paused) {
      var noted
      try {
        noted = trace.operation(op, a, b, c, d)
        // eslint-disable-next-line no-unused-vars -- ES5 has no catch without a name
      } catch (unreadable) {
        noted = [String(op)]
      }
      if (noted !== null) {
        entry.ops.push(noted)
        // The answer to this call, or the response to this request, is withheld.
        if (noted[0] === 'bridge' && has(redactPlugins, noted[1])) {
          redactedIds[noted[3]] = true
        } else if (noted[0] === 'fetch' && has(redactHosts, hostOf(noted[3]))) {
          redactedFetches[String(noted[1])] = true
        }
      }
    }
    // By count: the host function of a shell may have no apply.
    switch (arguments.length) {
      case 1:
        return host(op)
      case 2:
        return host(op, a)
      case 3:
        return host(op, a, b)
      case 4:
        return host(op, a, b, c)
      case 5:
        return host(op, a, b, c, d)
      default:
        return host(op, a, b, c, d, e)
    }
  }
  for (var i = 0; i < ENTRIES.length; i++) intercept(ENTRIES[i])
  watchHook()

  global.__wearRecorder = {
    /**
     * Ends the entry that runs and posts every record that waits: to
     * `sink(json)` when one is given, otherwise through the transport.
     */
    flush: function (sink) {
      finish()
      post(true, sink)
    },
    /** For a harness: nothing is noted until the next entry begins. */
    pause: function () {
      paused = true
    },
  }

  // Entry 0: the evaluation of the app script, which goes on after this file.
  begin(undefined)
})(globalThis)
