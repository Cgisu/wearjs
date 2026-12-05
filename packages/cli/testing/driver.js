/* global __wearHost */
// The scripted shell of the conformance runs. It runs inside the engine under
// test, after bootstrap.js and before the scenario and the app bundle, and is
// ES5 so that it runs unchanged in QuickJS, in Rhino and in Node.
//
// A harness hands it every host operation the script makes
// (__conformanceHost), calls __conformanceIdle when nothing is queued, and
// performs the calls the driver asks for with `conformance.call`, through
// the engine's production call path. The driver answers plugin calls from
// the scenario's tables, runs timers on virtual time, runs the scenario's
// steps one at a time and builds the transcript.
;(function (global) {
  'use strict'

  var scenario = null
  // The transcript, and the run's state that a restart carries over.
  var transcript = []
  var stepIndex = 0
  var now = 0
  // What the steps read.
  var renders = []
  var calls = []
  var batches = []
  var consoleLines = []
  var errors = []
  var snapshot = null
  // Timers of the bootstrap, by id: when each is due, in virtual milliseconds.
  var timers = {}
  var timerOrder = 0
  // Host operations this engine entry queued.
  var queued = 0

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
  function encode(value) {
    if (value === undefined) return 'u:'
    if (typeof value === 'boolean') return value ? 'b:1' : 'b:0'
    if (typeof value === 'number') return 'n:' + String(value)
    return 's:' + String(value)
  }

  // Asks the harness to call the global `name` with the arguments that follow.
  function call(name) {
    var payloads = ['conformance.call', name]
    for (var i = 1; i < arguments.length; i++) payloads.push(encode(arguments[i]))
    host.apply(null, payloads)
  }

  function record(entry) {
    transcript.push(entry)
  }

  function fail(message) {
    host('conformance.fail', message)
  }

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

  // The first node of `value`, in document order, of `type` that `predicate` accepts.
  function findNode(value, type, predicate) {
    if (value === null || typeof value !== 'object') return undefined
    if (isArray(value)) {
      for (var i = 0; i < value.length; i++) {
        var found = findNode(value[i], type, predicate)
        if (found !== undefined) return found
      }
      return undefined
    }
    if (value.type === type && (!predicate || predicate(value))) return value
    for (var key in value) {
      if (has(value, key) && key !== 'type') {
        var inner = findNode(value[key], type, predicate)
        if (inner !== undefined) return inner
      }
    }
    return undefined
  }

  function lastRender() {
    return renders[renders.length - 1]
  }

  function respond(callbackId, data) {
    call('__wearNativeResponse', callbackId, data === undefined ? undefined : JSON.stringify(data))
  }

  function respondFailure(callbackId, code, message) {
    call('__wearNativeResponse', callbackId, undefined, code, message)
  }

  // What a shell answers for a plugin whose capability is off.
  function disabled(plugin) {
    var settings = (scenario && scenario.capabilities) || {}
    var key = has(settings, plugin) ? settings[plugin] : plugin
    return {
      fail: [
        'DISABLED',
        plugin +
          ' is disabled: set "capabilities": { "' +
          key +
          '": true } in wear.config.json and run wear sync',
      ],
    }
  }

  function recordCall(key) {
    var quiet = (scenario && scenario.unrecorded) || []
    for (var i = 0; i < quiet.length; i++) if (quiet[i] === key) return
    record({ call: key })
  }

  function bridge(callbackId, plugin, method, argsJson) {
    var key = plugin + '.' + method
    var args
    try {
      args = JSON.parse(argsJson)
    } catch (error) {
      args = { unparsed: String(error) }
    }
    calls.push({ plugin: plugin, method: method, args: args })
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
      } else {
        recordCall(key)
        if (method === 'saveSnapshot') snapshot = args.snapshot
      }
      respond(callbackId)
      return
    }
    recordCall(key)
    var tables = (scenario && scenario.plugins) || {}
    var handler = has(tables, key) ? tables[key] : undefined
    var answer =
      handler === undefined
        ? disabled(plugin)
        : typeof handler === 'function'
          ? handler(args, api, argsJson)
          : handler
    if (answer && answer.hold) return
    if (answer && answer.raw !== undefined) {
      // Data text as it is, JSON or not.
      call('__wearNativeResponse', callbackId, answer.raw)
    } else if (answer && answer.fail) {
      respondFailure(callbackId, answer.fail[0], answer.fail[1])
    } else {
      respond(callbackId, answer ? answer.ok : undefined)
    }
  }

  function startFetch(json) {
    var spec = JSON.parse(json)
    record({ fetch: spec.method + ' ' + spec.url })
    var routes = (scenario && scenario.fetch) || {}
    var route = has(routes, spec.url) ? routes[spec.url] : { error: 'no route for ' + spec.url }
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

  function devtoolsBatch(json) {
    var events = JSON.parse(json)
    batches.push(events)
    var types = []
    for (var i = 0; i < events.length; i++) types.push(events[i].type)
    record({ devtools: types })
  }

  // The first line of a console text: the rest of an error's is its stack,
  // which differs between engines.
  function firstLine(text) {
    var end = text.indexOf('\n')
    return end < 0 ? text : text.slice(0, end)
  }

  global.__conformanceHost = function (op, a, b, c, d) {
    queued = 0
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
  // or runs the next step, or ends the run with the transcript.
  global.__conformanceIdle = function () {
    queued = 0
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
    if (scenario === null) {
      fail('no scenario was defined')
      return
    }
    while (stepIndex < scenario.steps.length) {
      var step = scenario.steps[stepIndex++]
      try {
        step(api)
      } catch (error) {
        fail(
          'step ' +
            stepIndex +
            ' of ' +
            scenario.name +
            ': ' +
            (error && error.message ? error.message : String(error)),
        )
        return
      }
      if (queued > 0) return
    }
    host('conformance.done', serialize(transcript))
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
    transcript = state.transcript
    stepIndex = state.stepIndex
    now = state.now
  }

  // The scenario file defines the run.
  global.__scenario = function (definition) {
    scenario = definition
    // A scenario with a clock reads the time from the virtual one, which
    // moves only when a step advances it, so that a run does not depend on
    // how fast the engine is.
    if (typeof definition.clock === 'number') {
      Date.now = function () {
        return definition.clock + now
      }
    }
  }

  function action(handlerId, value) {
    var last = lastRender()
    var payload = { handlerId: handlerId, renderId: last ? last.renderId : undefined }
    if (value !== undefined) payload.value = String(value)
    call('__wearNativeEvent', 'Ui', 'action', JSON.stringify(payload))
  }

  function handler(node, key) {
    if (!node) throw new Error('no node to act on')
    if (typeof node[key] !== 'string') throw new Error('the ' + node.type + ' has no ' + key)
    return node[key]
  }

  // What a step can do.
  var api = {
    // A development bundle runs with the developer-tools transport.
    dev: function () {
      return typeof global.__wearDevtoolsTransport !== 'undefined'
    },
    render: lastRender,
    renders: function () {
      return renders.slice()
    },
    calls: function (key) {
      var out = []
      for (var i = 0; i < calls.length; i++) {
        if (key === undefined || calls[i].plugin + '.' + calls[i].method === key) out.push(calls[i])
      }
      return out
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
    snapshot: function () {
      return snapshot
    },
    find: function (type, predicate) {
      var last = lastRender()
      return last ? findNode(last.screen.body, type, predicate) : undefined
    },
    tap: function (node) {
      action(handler(node, 'onTap'))
    },
    select: function (node, id) {
      action(handler(node, 'onSelect'), id)
    },
    change: function (node, value) {
      action(handler(node, 'onChange'), value)
    },
    back: function () {
      action('__back')
    },
    // An action as a shell would send it, with any render id.
    action: function (handlerId, value, renderId) {
      var payload = { handlerId: handlerId, renderId: renderId }
      if (value !== undefined) payload.value = String(value)
      call('__wearNativeEvent', 'Ui', 'action', JSON.stringify(payload))
    },
    event: function (plugin, name, data) {
      call('__wearNativeEvent', plugin, name, JSON.stringify(data))
    },
    phase: function (name) {
      call('__wearNativeEvent', 'Ui', 'lifecycle', JSON.stringify({ phase: name }))
    },
    devtoolsCommand: function (command) {
      call('__wearDevtoolsCommand', JSON.stringify(command))
    },
    // Any call of a global through the harness, as a shell makes it.
    call: call,
    advance: function (ms) {
      now += ms
      // Something must be queued for the step to end; the call below finds
      // no function and does nothing, and the due timers fire next.
      call('__conformanceAfterAdvance')
    },
    restart: function () {
      host(
        'conformance.restart',
        JSON.stringify({
          transcript: transcript.concat([{ restart: true }]),
          stepIndex: stepIndex,
          now: now,
        }),
        snapshot === null ? '' : snapshot,
      )
    },
    note: function (name, value) {
      var entry = {}
      entry[name] = value
      record(entry)
    },
    expect: function (condition, message) {
      if (!condition) throw new Error(message)
    },
  }
})(globalThis)
