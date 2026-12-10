/* global __wearHost */
// The scripted shell of a run: the conformance runs, and the scenarios of an
// app. It runs inside the engine under test, after bootstrap.js and trace.js
// and before the scenario and the app bundle, and is ES5 so that it runs
// unchanged in QuickJS, in Rhino and in Node.
//
// A harness hands it every host operation the script makes
// (__conformanceHost), calls __conformanceIdle when nothing is queued, and
// performs the calls the driver asks for with `conformance.call`, through
// the engine's production call path. The driver answers plugin calls from
// the scenario's tables, runs timers and the clock on virtual time, runs the
// scenario's steps one at a time and builds the transcript.
//
// A step may return a promise: each action of `t` returns one that settles
// when the app is idle (nothing queued, no timer due), and the step's next
// statement runs as a promise job of that turn. A run from a test runner is
// `external`: it has no steps, and the driver tells the harness when the
// app is idle (`conformance.idle`) instead of ending the run.
;(function (global) {
  'use strict'

  // The clock and the seed of a scenario that names neither: 2026-01-01T00:00Z.
  var DEFAULT_CLOCK = 1767225600000
  var DEFAULT_SEED = 1

  var EngineDate = global.Date
  var scenario = null
  // The project's plugins, from the run's configuration (__conformanceConfig).
  var plugins = []
  // The transcript, and the run's state that a restart carries over.
  var transcript = []
  // The records of a recording, per script start, and the parts of a record
  // that are still arriving (devtoolsBatch).
  var recordings = []
  var recordParts = []
  var stepIndex = 0
  var now = 0
  var kept = {}
  var used = {}
  var handWritten = {}
  var answerCounts = {}
  // The virtual clock's start, and the generator behind Math.random.
  var clock = DEFAULT_CLOCK
  var generator = null
  // What the steps read.
  var renders = []
  var calls = []
  var fetches = []
  var batches = []
  var consoleLines = []
  var errors = []
  var snapshot = null
  // The developer-tools hook of a development bundle, and the state it reported.
  var hook = null
  var appState
  var stores = {}
  // Timers of the bootstrap, by id: when each is due, in virtual milliseconds.
  var timers = {}
  var timerOrder = 0
  // Host operations this engine entry queued.
  var queued = 0
  // Set once the last step has run and a turn was asked for before the end.
  var drained = false
  // The step whose promise has not settled yet.
  var waiting = null
  // The actions that wait for the app to be idle.
  var idleWaiters = []
  // The open request the shell holds for Ui.takeOpen (JSON text), and one a
  // relaunch hands over only after the first render.
  var openHeld = null
  var lateOpen = null
  // Inside a real shell: the held request went to the shell's holder, which
  // answers Ui.takeOpen. A request the holder refuses stays here.
  var openInShell = false
  // The sources the shells' holders take (WearOpen.sources).
  var SHELL_SOURCES = ['notification', 'surface', 'url', 'session', 'plugin', 'devtools', 'test']

  var has = function (object, key) {
    return Object.prototype.hasOwnProperty.call(object, key)
  }
  var isArray = function (value) {
    return Object.prototype.toString.call(value) === '[object Array]'
  }

  // The Wear OS shell's host function has no Function.prototype (no apply),
  // so it is called directly, with as many arguments as were given.
  function host(op, a, b, c, d, e) {
    queued++
    switch (arguments.length) {
      case 1:
        return __wearHost(op)
      case 2:
        return __wearHost(op, a)
      case 3:
        return __wearHost(op, a, b)
      case 4:
        return __wearHost(op, a, b, c)
      case 5:
        return __wearHost(op, a, b, c, d)
      default:
        return __wearHost(op, a, b, c, d, e)
    }
  }

  // One argument of a conformance.call: its kind in the first two characters.
  var encode = global.__wearTrace.encode

  // Asks the harness to call the global `name` with the arguments that follow.
  function call(name) {
    var payloads = ['conformance.call', name]
    for (var i = 1; i < arguments.length; i++) payloads.push(encode(arguments[i]))
    host.apply(null, payloads)
  }

  function record(entry) {
    transcript.push(entry)
  }

  // Ends the run. The second payload is what a report shows beside the
  // message: the screen as text and the last calls.
  function fail(message) {
    var last = []
    for (var i = Math.max(0, calls.length - 5); i < calls.length; i++) {
      last.push(calls[i].plugin + '.' + calls[i].method + ' ' + show(calls[i].args, 120))
    }
    var tree = ''
    try {
      var render = lastRender()
      if (render) tree = treeText(render, {})
    } catch (error) {
      tree = 'the screen cannot be printed: ' + String(error)
    }
    host('conformance.fail', message, JSON.stringify({ tree: tree, calls: last }))
  }

  /* ---------------------------------------------------------------- */
  /* The render tree                                                    */
  /* ---------------------------------------------------------------- */

  // The types of the nodes under `value`, in document order.
  function nodeTypes(value, out) {
    if (value === null || typeof value !== 'object') return out
    if (isArray(value)) {
      for (var i = 0; i < value.length; i++) nodeTypes(value[i], out)
      return out
    }
    if (typeof value.type === 'string') out.push(value.type)
    for (var key in value) {
      if (has(value, key) && key !== 'type') nodeTypes(value[key], out)
    }
    return out
  }

  // Every node of `value` of `type` that `accept` takes, in document order.
  function collect(value, type, accept, out, first) {
    if (value === null || typeof value !== 'object') return out
    if (isArray(value)) {
      for (var i = 0; i < value.length; i++) {
        collect(value[i], type, accept, out, first)
        if (first && out.length > 0) return out
      }
      return out
    }
    if (value.type === type && accept(value)) {
      out.push(value)
      if (first) return out
    }
    for (var key in value) {
      if (has(value, key) && key !== 'type') {
        collect(value[key], type, accept, out, first)
        if (first && out.length > 0) return out
      }
    }
    return out
  }

  // The name a node is known by: its label, or its title, or a text's value.
  function nameOf(node) {
    if (typeof node.label === 'string') return node.label
    if (typeof node.title === 'string') return node.title
    if (node.type === 'text' && typeof node.value === 'string') return node.value
    return undefined
  }

  // What `get`, `find` and `all` take after the type: nothing, a name, a
  // key as `#key`, an object of props, or a function.
  function matcher(match) {
    if (match === undefined) {
      return function () {
        return true
      }
    }
    if (typeof match === 'function') return match
    if (typeof match === 'string') {
      if (match.charAt(0) === '#') {
        return function (node) {
          return node.key === match.slice(1)
        }
      }
      return function (node) {
        return nameOf(node) === match
      }
    }
    return function (node) {
      for (var key in match) {
        if (has(match, key) && JSON.stringify(node[key]) !== JSON.stringify(match[key])) {
          return false
        }
      }
      return true
    }
  }

  function describeMatch(match) {
    if (match === undefined) return ''
    if (typeof match === 'string')
      return ' ' + (match.charAt(0) === '#' ? match : JSON.stringify(match))
    if (typeof match === 'function') return ' that the function accepts'
    return ' with ' + JSON.stringify(match)
  }

  function lastRender() {
    return renders[renders.length - 1]
  }

  function screenBody() {
    var last = lastRender()
    return last ? last.screen.body : []
  }

  function screenName() {
    var last = lastRender()
    if (!last) return 'no screen yet'
    return typeof last.screen.title === 'string'
      ? 'screen ' + JSON.stringify(last.screen.title)
      : 'the screen'
  }

  function get(type, match) {
    var found = collect(screenBody(), type, matcher(match), [], true)
    if (found.length > 0) return found[0]
    var others = collect(screenBody(), type, matcher(undefined), [], false)
    var names = []
    for (var i = 0; i < others.length; i++) {
      var name = nameOf(others[i])
      names.push(name === undefined ? '(unnamed)' : JSON.stringify(name))
    }
    throw new Error(
      'no ' +
        type +
        describeMatch(match) +
        ' on ' +
        screenName() +
        (names.length > 0 ? ' (' + type + ' there: ' + names.join(', ') + ')' : ' (none there)'),
    )
  }

  // The values of the text nodes on the screen, in document order.
  function texts() {
    var found = collect(screenBody(), 'text', matcher(undefined), [], false)
    var out = []
    for (var i = 0; i < found.length; i++) out.push(found[i].value)
    return out
  }

  // A render as text (trace.js).
  var treeText = global.__wearTrace.treeText

  /* ---------------------------------------------------------------- */
  /* Answers                                                            */
  /* ---------------------------------------------------------------- */

  function respond(callbackId, data) {
    call('__wearNativeResponse', callbackId, data === undefined ? undefined : JSON.stringify(data))
  }

  function respondFailure(callbackId, code, message) {
    call('__wearNativeResponse', callbackId, undefined, code, message)
  }

  // The plugin of the project named `name` on the bridge, if any.
  function pluginOf(name) {
    for (var i = 0; i < plugins.length; i++) if (plugins[i].name === name) return plugins[i]
    return undefined
  }

  // Whether a plugin's capability is on: the scenario's `capabilities`, else the project's.
  function isOn(plugin) {
    var settings = (scenario && scenario.capabilities) || {}
    return has(settings, plugin.capability) ? settings[plugin.capability] === true : plugin.on
  }

  function recordCall(key) {
    var quiet = (scenario && scenario.unrecorded) || []
    for (var i = 0; i < quiet.length; i++) if (quiet[i] === key) return
    record({ call: key })
  }

  // The answer of a call from the scenario's tables, checked; undefined when
  // the run fails instead.
  function answerOf(entry, argsJson) {
    var key = entry.plugin + '.' + entry.method
    var tables = (scenario && scenario.plugins) || {}
    if (!has(tables, key)) {
      var plugin = pluginOf(entry.plugin)
      if (plugin !== undefined && !isOn(plugin)) {
        // What a shell answers for a plugin whose capability is off.
        return {
          fail: [
            'DISABLED',
            entry.plugin +
              ' is disabled: set ' +
              plugin.setting +
              ' in wear.config.json and run wear sync',
          ],
        }
      }
      fail(
        'the scenario has no answer for ' +
          key +
          "; add it to `plugins`, for example `'" +
          key +
          "': ok()`",
      )
      return undefined
    }
    used[key] = true
    var answer = tables[key]
    if (isArray(answer)) {
      // One answer per call, the last one repeated.
      var count = answerCounts[key] || 0
      answerCounts[key] = count + 1
      answer = answer[Math.min(count, answer.length - 1)]
    }
    try {
      if (typeof answer === 'function') answer = answer(entry.args, api, argsJson)
      return checked(answer, entry.plugin, entry.method)
    } catch (error) {
      fail(
        'the answer for ' + key + ': ' + (error && error.message ? error.message : String(error)),
      )
      return undefined
    }
  }

  // An answer as the shell would give it. A failure of a table
  // (`{ failure }`) is resolved by the scenario's `resolve`; a failure
  // written by hand (`{ fail: [code, message] }` without `table`) is for a
  // plugin of the app only, as a plugin of a package has a failure table.
  function checked(answer, plugin, method) {
    var key = plugin + '.' + method
    if (answer !== null && typeof answer === 'object' && answer.failure !== undefined) {
      if (!scenario || typeof scenario.resolve !== 'function') {
        throw new Error('a failure of a table needs the scenario() of @wearjs/testing')
      }
      answer = scenario.resolve(answer, plugin, method)
    }
    if (answer !== null && typeof answer === 'object' && answer.fail && !answer.table) {
      var known = pluginOf(plugin)
      if (known !== undefined && known.package) {
        throw new Error(
          'a failure written by hand; ' +
            plugin +
            ' is a plugin of ' +
            known.package +
            ', so answer it with an entry of its failure table (' +
            known.package +
            '/failures)',
        )
      }
      handWritten[key] = true
    }
    return answer
  }

  function deliver(entry, answer) {
    if (answer && answer.hold) {
      entry.held = true
      return
    }
    if (answer && answer.raw !== undefined) {
      // Data text as it is, JSON or not.
      call('__wearNativeResponse', entry.id, answer.raw)
    } else if (answer && answer.fail) {
      respondFailure(entry.id, answer.fail[0], answer.fail[1])
    } else {
      respond(entry.id, answer ? answer.ok : undefined)
    }
  }

  function bridge(callbackId, plugin, method, argsJson) {
    var key = plugin + '.' + method
    var args
    try {
      args = JSON.parse(argsJson)
    } catch (error) {
      args = { unparsed: String(error) }
    }
    var entry = { plugin: plugin, method: method, args: args, id: callbackId }
    calls.push(entry)
    if (plugin === 'Ui') {
      if (method === 'render') {
        renders.push(args)
        record({
          render: renders.length,
          depth: args.depth,
          canGoBack: args.canGoBack,
          title: args.screen.title,
          nodes: nodeTypes(args.screen.body, []),
        })
      } else if (method === 'takeOpen' && openHeld !== null) {
        // The held request, handed over once.
        var handed = openHeld
        openHeld = null
        record({ call: key, open: routeOf(handed) })
        // Inside a real shell (harness.js) the shell answers with the request it holds.
        if (!openInShell) call('__wearNativeResponse', callbackId, handed)
        openInShell = false
        return
      } else {
        recordCall(key)
        if (method === 'saveSnapshot') snapshot = args.snapshot
      }
      // Inside a real shell (harness.js) the shell draws the render and answers it.
      if (method !== 'render' || global.__conformanceDevice !== true) respond(callbackId)
      return
    }
    recordCall(key)
    var answer = answerOf(entry, argsJson)
    if (answer !== undefined) deliver(entry, answer)
  }

  function startFetch(json) {
    var spec = JSON.parse(json)
    fetches.push(spec)
    record({ fetch: spec.method + ' ' + spec.url })
    var routes = (scenario && scenario.fetch) || {}
    if (!has(routes, spec.url)) {
      fail(
        'the scenario has no answer for ' +
          spec.method +
          ' ' +
          spec.url +
          '; add it to `fetch`, for example `' +
          JSON.stringify(spec.url) +
          ': { status: 200, body: "{}" }`',
      )
      return
    }
    var route = routes[spec.url]
    if (typeof route === 'function') route = route(spec, api)
    if (route.hold) return
    call(
      '__wearFetchDone',
      spec.id,
      route.status === undefined ? 0 : route.status,
      route.body === undefined ? '' : route.body,
      route.error === undefined ? '' : route.error,
    )
  }

  // A batch of the developer tools. The records of a recording (an app
  // script that carries testing/recorder.js) are kept apart, one list of
  // record texts per script start, and join the transcript at its end.
  function devtoolsBatch(json) {
    var events = JSON.parse(json)
    var others = []
    var types = []
    for (var i = 0; i < events.length; i++) {
      if (events[i].type === 'record') {
        noteRecord(events[i])
      } else {
        others.push(events[i])
        types.push(events[i].type)
      }
    }
    if (others.length === 0) return
    batches.push(others)
    record({ devtools: types })
  }

  // A stored transcript holds nothing of the machine that made it: a
  // header keeps the offset 0 for its time zone, and "bundle" for the id of
  // the bundle, which the paths of the build's source map go into.
  function noteRecord(event) {
    var text = event.text
    if (event.of !== undefined) {
      recordParts.push(text)
      if (recordParts.length < event.of) return
      text = recordParts.join('')
      recordParts = []
    }
    if (event.seq === 0) {
      var header = JSON.parse(text)
      header.zone = 0
      if (typeof header.bundleId === 'string') header.bundleId = 'bundle'
      text = JSON.stringify(header)
      recordings.push([])
    }
    if (recordings.length === 0) recordings.push([])
    recordings[recordings.length - 1].push(text)
  }

  // The harness's own turns are no entries of the recorded script.
  function pauseRecorder() {
    var recorder = global.__wearRecorder
    if (recorder !== undefined) recorder.pause()
  }

  // The records that wait, and the entry that runs, join the recording.
  function flushRecorder() {
    var recorder = global.__wearRecorder
    if (recorder !== undefined) recorder.flush(devtoolsBatch)
  }

  // The first line of a console text: the rest of an error's is its stack,
  // which differs between engines.
  function firstLine(text) {
    var end = text.indexOf('\n')
    return end < 0 ? text : text.slice(0, end)
  }

  global.__conformanceHost = function (op, a, b, c, d) {
    queued = 0
    pauseRecorder()
    if (op === 'bridge') {
      bridge(a, b, c, d)
    } else if (op === 'timer.set') {
      var spec = JSON.parse(a)
      timers[spec.id] = {
        due: now + (spec.ms || 0),
        ms: spec.ms || 0,
        repeat: spec.repeat === true,
        order: timerOrder++,
      }
    } else if (op === 'timer.clear') {
      delete timers[a]
    } else if (op === 'fetch') {
      startFetch(a)
    } else if (op === 'console') {
      consoleLines.push(a)
      if (a.indexOf('warn: ') === 0 || a.indexOf('error: ') === 0) record({ console: firstLine(a) })
    } else if (op === 'devchannel.post') {
      devtoolsBatch(a)
    } else if (op === 'incompatible') {
      record({ incompatible: a, scriptVersion: b })
    } else if (op === 'conformance.error') {
      // An evaluation or a call of the harness failed; the text differs between engines.
      errors.push(a)
      global.__conformanceErrorCount = errors.length
      record({ error: true })
    } else if (op === 'conformance.rejection') {
      errors.push(a)
      record({ rejection: true })
    } else {
      record({ unknownOperation: op })
    }
  }

  /* ---------------------------------------------------------------- */
  /* The developer tools' state                                         */
  /* ---------------------------------------------------------------- */

  function noteEvent(event) {
    if (event && event.type === 'state') {
      if (event.scope === 'app') appState = event.state
      else if (event.scope === 'store') stores[event.store] = event.state
    }
  }

  // A development bundle publishes its state to the hook synchronously; the
  // driver listens from the first idle turn and reads what came before from
  // the hook's buffer. The transport script is not needed for it.
  function listen() {
    if (hook !== null) return
    var candidate = global.__WEAR_DEVTOOLS__
    if (!candidate || typeof candidate.subscribe !== 'function') return
    hook = candidate
    var before = hook.buffered()
    for (var i = 0; i < before.length; i++) noteEvent(before[i])
    hook.subscribe(noteEvent)
  }

  function needsHook(what) {
    listen()
    if (hook === null) {
      throw new Error(
        what +
          ' needs a development bundle, whose developer-tools hook reports it; this run has a release bundle',
      )
    }
    return hook
  }

  /* ---------------------------------------------------------------- */
  /* Steps                                                              */
  /* ---------------------------------------------------------------- */

  // The timer due first, or undefined when none is due at the current time.
  function dueTimer() {
    var next
    for (var id in timers) {
      if (!has(timers, id)) continue
      var timer = timers[id]
      if (timer.due > now) continue
      if (
        next === undefined ||
        timer.due < next.due ||
        (timer.due === next.due && timer.order < next.order)
      ) {
        next = { id: id, due: timer.due, order: timer.order }
      }
    }
    return next
  }

  // Called by the harness when nothing is queued: fires the next due timer,
  // or settles the actions that waited for the app to be idle, or runs the
  // next step, or ends the run with the transcript.
  global.__conformanceIdle = function () {
    queued = 0
    pauseRecorder()
    listen()
    if (lateOpen !== null) {
      // The request of a relaunch with `late`: the shell has it only after
      // the first render, and tells the script. On a device it goes to the
      // shell's holder, as a request of a step does.
      openHeld = lateOpen
      lateOpen = null
      handOpen()
      return
    }
    var due = dueTimer()
    if (due !== undefined) {
      var timer = timers[due.id]
      if (timer.repeat) {
        timer.due += Math.max(timer.ms, 1)
        timer.order = timerOrder++
      } else {
        delete timers[due.id]
      }
      call('__wearTimerFire', Number(due.id))
      return
    }
    if (idleWaiters.length > 0) {
      var settled = idleWaiters
      idleWaiters = []
      for (var i = 0; i < settled.length; i++) settled[i]()
      // A turn of its own, after which the steps that awaited an action go on.
      call('__conformanceTurn')
      return
    }
    if (scenario === null) {
      fail('no scenario was defined')
      return
    }
    if (skipped()) {
      host('conformance.done', serialize([{ skipped: global.WEAR_PLATFORM }]))
      return
    }
    if (waiting !== null) {
      if (!waiting.settled) {
        fail(
          'step ' +
            waiting.step +
            ' of ' +
            scenario.name +
            ' waits for something that no action of t settles: await the actions of t,' +
            ' and t.advance(ms) for time to pass',
        )
        return
      }
      var ended = waiting
      waiting = null
      if (ended.failed) {
        failStep(ended.step, ended.error)
        return
      }
    }
    var steps = scenario.steps || []
    while (stepIndex < steps.length) {
      var step = steps[stepIndex++]
      var result
      try {
        result = step(api)
      } catch (error) {
        failStep(stepIndex, error)
        return
      }
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        awaitStep(stepIndex, result)
        // The turn in which the step's promise jobs have run.
        if (queued === 0) call('__conformanceTurn')
        return
      }
      if (queued > 0) return
    }
    if (scenario.external === true) {
      host('conformance.idle')
      return
    }
    if (!drained) {
      // The run ends once the app is idle after the last step: what that step
      // left queued, such as a console line, is handled and
      // recorded first.
      drained = true
      call('__conformanceTurn')
      return
    }
    finish()
  }

  function skipped() {
    var platforms = scenario.platforms
    if (!isArray(platforms)) return false
    for (var i = 0; i < platforms.length; i++)
      if (platforms[i] === global.WEAR_PLATFORM) return false
    return true
  }

  // The end of a run: the answers no call used and the failures written by
  // hand join the transcript.
  function finish() {
    var unused = []
    var tables = scenario.plugins || {}
    for (var key in tables) if (has(tables, key) && !used[key]) unused.push(key)
    if (unused.length > 0) record({ unused: unused })
    var plain = []
    for (var name in handWritten) if (has(handWritten, name)) plain.push(name)
    if (plain.length > 0) record({ notFromTable: plain })
    flushRecorder()
    for (var r = 0; r < recordings.length; r++) record({ recording: recordings[r] })
    host('conformance.done', serialize(transcript))
  }

  // A step that returned a promise: the run goes on once it settles.
  function awaitStep(index, promise) {
    var current = { step: index, settled: false, failed: false, error: undefined }
    waiting = current
    promise.then(
      function () {
        current.settled = true
      },
      function (error) {
        current.settled = true
        current.failed = true
        current.error = error
      },
    )
  }

  function failStep(index, error) {
    fail(
      'step ' +
        index +
        ' of ' +
        scenario.name +
        ': ' +
        (error && error.message ? error.message : String(error)),
    )
  }

  // A promise that settles when the app is next idle: what an action returns.
  function whenIdle() {
    return new Promise(function (resolve) {
      idleWaiters.push(resolve)
    })
  }

  // One entry per line, so that a difference between transcripts reads as a line.
  function serialize(entries) {
    var lines = []
    for (var i = 0; i < entries.length; i++) lines.push(JSON.stringify(entries[i]))
    return '[\n' + lines.join(',\n') + '\n]\n'
  }

  // A restarted engine takes the run over from the one before it.
  global.__conformanceResume = function (json) {
    var state = JSON.parse(json)
    recordings = state.recordings || []
    transcript = state.transcript
    stepIndex = state.stepIndex
    now = state.now
    kept = state.kept || {}
    used = state.used || {}
    handWritten = state.handWritten || {}
    answerCounts = state.answerCounts || {}
    if (typeof state.random === 'number') generator = global.__wearTrace.seededRandom(state.random)
    // The request of the first start is not offered again; the relaunch's own is.
    delete global.__WEAR_OPEN__
    if (typeof state.open === 'string') {
      if (state.late === true) lateOpen = state.open
      else if (global.__conformanceDevice !== true) offerOpen(state.open)
      else if (typeof global.__conformanceOffered === 'string') {
        // On a device the shell offered it: the script before this one
        // handed it to the shell's holder (harness.js).
        offerOpen(global.__conformanceOffered)
      } else host('conformance.fail', 'the shell offered no open request to the relaunched app')
    }
  }

  // The project's plugins: each with its name on the bridge, the capability
  // that turns it on, whether it is on, the setting a DISABLED message
  // quotes, and the package it comes from.
  global.__conformanceConfig = function (config) {
    plugins = (config && config.plugins) || []
  }

  // The scenario file defines the run. Date reads the virtual clock, which
  // moves only when a step advances it, so that a run does not depend on
  // when it runs or on how fast the engine is; Math.random is a seeded
  // generator (trace.js).
  global.__scenario = function (definition) {
    var trace = global.__wearTrace
    if (trace === undefined) throw new Error('trace.js must be evaluated before the scenario')
    scenario = definition
    clock = typeof definition.clock === 'number' ? definition.clock : DEFAULT_CLOCK
    global.Date = trace.virtualDate(EngineDate, function () {
      return clock + now
    })
    generator = trace.seededRandom(
      typeof definition.seed === 'number' ? definition.seed : DEFAULT_SEED,
    )
    Math.random = function random() {
      return generator.next()
    }
    api.platform = global.WEAR_PLATFORM
    // The open request of the first start, offered before the app runs.
    if (definition.open !== undefined && definition.open !== null) {
      offerOpen(openText(definition.open))
    }
  }

  // An open request as a shell hands it over, as JSON text: `v` 1 and the
  // source `test` unless the request gives its own.
  // The held request to the script: inside a real shell through the shell's
  // holder, when the holder takes it (a request of version 1 from a source
  // a shell knows); otherwise as a shell does, from here.
  function handOpen() {
    var raw = null
    try {
      raw = JSON.parse(openHeld)
      // eslint-disable-next-line no-unused-vars -- ES5 has no catch without a name
    } catch (unreadable) {
      raw = null
    }
    openInShell =
      global.__conformanceDevice === true &&
      raw !== null &&
      raw.v === 1 &&
      SHELL_SOURCES.indexOf(raw.source) >= 0
    if (openInShell) host('conformance.open', openHeld)
    else call('__wearNativeEvent', 'Ui', 'open', '{}')
  }

  function openText(request) {
    var raw = { v: 1, source: 'test' }
    for (var key in request) if (has(request, key)) raw[key] = request[key]
    return JSON.stringify(raw)
  }

  function routeOf(text) {
    try {
      var route = JSON.parse(text).route
      return typeof route === 'string' ? route : null
      // eslint-disable-next-line no-unused-vars -- ES5 has no catch without a name
    } catch (unreadable) {
      return null
    }
  }

  // A request offered before the app runs: through the shell's entry when
  // bootstrap.js has it, as a shell offers it, otherwise into the global
  // that entry fills.
  function offerOpen(text) {
    if (typeof global.__wearOpen === 'function') global.__wearOpen(text)
    else global.__WEAR_OPEN__ = text
  }

  // What the harness needs to know of the scenario before the app runs.
  global.__conformancePlan = function () {
    if (scenario === null) return JSON.stringify(null)
    return JSON.stringify({
      name: scenario.name,
      bundle: scenario.bundle === 'release' ? 'release' : 'dev',
      skipped: skipped(),
      timeZone: typeof scenario.timeZone === 'string' ? scenario.timeZone : undefined,
    })
  }

  function action(handlerId, value) {
    var last = lastRender()
    var payload = { handlerId: handlerId, renderId: last ? last.renderId : undefined }
    if (value !== undefined) payload.value = String(value)
    call('__wearNativeEvent', 'Ui', 'action', JSON.stringify(payload))
    return whenIdle()
  }

  function handler(node, key) {
    if (!node) throw new Error('no node to act on')
    if (typeof node[key] !== 'string') throw new Error('the ' + node.type + ' has no ' + key)
    return node[key]
  }

  // Data that outlives a relaunch, or leaves the engine: JSON.
  function copyOf(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
  }

  // `options.open`: the request the new engine is offered before the app
  // runs, or with `late`, only after its first render.
  function relaunch(options) {
    var given = options || {}
    var open = given.open === undefined || given.open === null ? undefined : openText(given.open)
    var late = open !== undefined && given.late === true
    var entry = { restart: true }
    if (open !== undefined) entry.open = routeOf(open)
    if (late) entry.late = true
    flushRecorder()
    host(
      'conformance.restart',
      JSON.stringify({
        recordings: recordings,
        transcript: transcript.concat([entry]),
        open: open,
        late: late,
        stepIndex: stepIndex,
        now: now,
        kept: kept,
        used: used,
        handWritten: handWritten,
        answerCounts: answerCounts,
        random: generator === null ? undefined : generator.state(),
      }),
      snapshot === null ? '' : snapshot,
    )
    // The engine ends here: the step goes no further.
    return new Promise(function () {})
  }

  // A value as JSON text, cut at `limit` characters (200).
  function show(value, limit) {
    var most = limit || 200
    var text = value === undefined ? 'undefined' : JSON.stringify(value)
    if (text === undefined) text = String(value)
    return text.length > most ? text.slice(0, most) + '…' : text
  }

  // Where `actual` first differs from `expected`, or null.
  function difference(actual, expected, path) {
    if (actual === expected) return null
    if (actual !== actual && expected !== expected) return null
    if (
      actual === null ||
      expected === null ||
      typeof actual !== 'object' ||
      typeof expected !== 'object' ||
      isArray(actual) !== isArray(expected)
    ) {
      return { path: path, actual: actual, expected: expected }
    }
    var inner
    if (isArray(actual)) {
      if (actual.length !== expected.length) {
        return { path: path + '.length', actual: actual.length, expected: expected.length }
      }
      for (var i = 0; i < actual.length; i++) {
        inner = difference(actual[i], expected[i], path + '[' + i + ']')
        if (inner !== null) return inner
      }
      return null
    }
    var key
    for (key in expected) {
      if (!has(expected, key)) continue
      inner = difference(actual[key], expected[key], path + '.' + key)
      if (inner !== null) return inner
    }
    for (key in actual) {
      if (has(actual, key) && !has(expected, key) && actual[key] !== undefined) {
        return { path: path + '.' + key, actual: actual[key], expected: undefined }
      }
    }
    return null
  }

  // What a step can do.
  var api = {
    platform: undefined,
    // A development bundle runs with the developer-tools transport.
    dev: function () {
      return typeof global.__wearDevtoolsTransport !== 'undefined'
    },
    render: lastRender,
    renders: function () {
      return renders.slice()
    },
    screen: function () {
      var last = lastRender()
      return last ? last.screen : undefined
    },
    depth: function () {
      var last = lastRender()
      return last ? last.depth : undefined
    },
    calls: function (key) {
      var out = []
      for (var i = 0; i < calls.length; i++) {
        if (key === undefined || calls[i].plugin + '.' + calls[i].method === key) out.push(calls[i])
      }
      return out
    },
    fetches: function () {
      return fetches.slice()
    },
    devtools: function () {
      return batches.slice()
    },
    console: function () {
      return consoleLines.slice()
    },
    errors: function () {
      return errors.slice()
    },
    // The snapshot the app last saved for a relaunch.
    saved: function () {
      return snapshot
    },
    get: get,
    find: function (type, match) {
      var found = collect(screenBody(), type, matcher(match), [], true)
      return found.length > 0 ? found[0] : undefined
    },
    all: function (type, match) {
      return collect(screenBody(), type, matcher(match), [], false)
    },
    text: texts,
    tree: function (options) {
      var last = lastRender()
      return last ? treeText(last, options || {}) : ''
    },
    state: function () {
      needsHook('t.state()')
      return appState
    },
    store: function (name) {
      needsHook('t.store()')
      return stores[name]
    },
    tap: function (node) {
      return action(handler(node, 'onTap'))
    },
    select: function (node, id) {
      return action(handler(node, 'onSelect'), id)
    },
    change: function (node, value) {
      return action(handler(node, 'onChange'), value)
    },
    back: function () {
      return action('__back')
    },
    // An action as a shell would send it, with any render id.
    action: function (handlerId, value, renderId) {
      var payload = { handlerId: handlerId, renderId: renderId }
      if (value !== undefined) payload.value = String(value)
      call('__wearNativeEvent', 'Ui', 'action', JSON.stringify(payload))
      return whenIdle()
    },
    event: function (plugin, name, data) {
      call('__wearNativeEvent', plugin, name, JSON.stringify(data))
      return whenIdle()
    },
    phase: function (name) {
      call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: name }))
      return whenIdle()
    },
    // The screen dims as a shell reports it: the display event, then the
    // phase `inactive`. `details` holds what differs from a dimmed screen
    // updated once a minute without burn-in protection or low-bit colors.
    dim: function (details) {
      var given = details || {}
      var display = {
        state: 'dimmed',
        updates: given.updates === 'second' ? 'second' : 'minute',
        burnIn: given.burnIn === true,
        lowBit: given.lowBit === true,
      }
      call('__wearNativeEvent', 'Ui', 'display', JSON.stringify(display))
      call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: 'inactive' }))
      return whenIdle()
    },
    // The screen comes back on: the display event, then the phase `active`.
    wake: function () {
      call('__wearNativeEvent', 'Ui', 'display', JSON.stringify({ state: 'on' }))
      call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: 'active' }))
      return whenIdle()
    },
    // A command of the developer tools, through the transport of a device session.
    devtoolsCommand: function (command) {
      call('__wearDevtoolsCommand', JSON.stringify(command))
      return whenIdle()
    },
    // A command of the developer tools, handed to the hook.
    command: function (command) {
      needsHook('t.command()').send(command)
      return whenIdle()
    },
    // An open request as a shell hands it over while the app runs: the
    // shell holds it, tells the script, and answers Ui.takeOpen with it.
    // Inside a real shell (harness.js) the shell's holder takes the request:
    // the shell sends the event and answers Ui.takeOpen.
    open: function (request) {
      openHeld = openText(request || {})
      handOpen()
      return whenIdle()
    },
    navigate: function (screenId, params) {
      var command = { type: 'navigate', screenId: screenId }
      if (params !== undefined) command.params = params
      needsHook('t.navigate()').send(command)
      return whenIdle()
    },
    // Answers a call that a `hold` answer left waiting.
    answer: function (held, answer) {
      var id = held && typeof held === 'object' ? held.id : held
      var entry
      for (var i = 0; i < calls.length; i++)
        if (calls[i].id === id && calls[i].held) entry = calls[i]
      if (entry === undefined)
        throw new Error('no call ' + String(id) + ' is waiting for an answer')
      entry.held = false
      deliver(entry, checked(answer, entry.plugin, entry.method))
      return whenIdle()
    },
    // Any call of a global through the harness, as a shell makes it.
    call: call,
    // The virtual time, in milliseconds since 1970.
    now: function () {
      return clock + now
    },
    advance: function (ms) {
      now += ms
      // Something must be queued for the step to end; the call below finds
      // no function and does nothing, and the due timers fire next.
      call('__conformanceAfterAdvance')
      return whenIdle()
    },
    // A new engine runs the next step, with the snapshot the app saved and
    // the open request of `options`; the variables of the scenario file
    // start over, and what `keep` kept is there.
    relaunch: relaunch,
    restart: relaunch,
    keep: function (name, value) {
      kept[name] = copyOf(value)
    },
    kept: function (name) {
      return copyOf(kept[name])
    },
    note: function (name, value) {
      var entry = {}
      entry[name] = value
      record(entry)
    },
    // The screen as text, under a name; a scenario file stores it.
    snapshot: function (name) {
      var last = lastRender()
      record({ snapshot: name, tree: last ? treeText(last, {}) : '' })
    },
    expect: function (condition, message) {
      if (!condition) throw new Error(message)
    },
    equal: function (actual, expected, message) {
      var found = difference(actual, expected, '')
      if (found === null) return
      throw new Error(
        (message ? message + ': ' : '') +
          (found.path === '' ? '' : 'at ' + found.path + ', ') +
          show(found.actual) +
          ' is not ' +
          show(found.expected),
      )
    },
  }

  // A run from a test runner reaches the step object from outside.
  global.__conformanceApi = api
})(globalThis)
