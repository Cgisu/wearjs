/* global __wearHost */
// The harness of a scenario inside a real shell: the shell of a simulator or
// an emulator, which a device session reloaded with one script (this file,
// trace.js, driver.js, the run's configuration, the scenario and the app's
// bundle, in that order) after its own bootstrap.js and transport script. It
// is ES5, like driver.js.
//
// It speaks the harness protocol of the QuickJS and Rhino harnesses from
// inside the script. It keeps the shell's host function as `real`, queues
// every host operation of the script instead, and handles one queued
// operation per turn, a timer of the real shell with an id the bootstrap's
// timers never reach. A `conformance.call` calls the named global; any other
// operation goes to the driver; with nothing queued the driver's idle turn
// runs. The app's timers, fetches and plugin calls stay the driver's, so the
// run keeps the scenario's answers and virtual time. A `Ui.render` also goes
// to the real shell, which draws it and answers it; a turn is idle only once
// every render handed to the shell is answered. What the shell sends on its
// own (the snapshot and the phase it offers a reloaded script, a tap, a
// plugin event) does not reach the app: the scenario's steps are its only
// input. An open request of a step (t.open) is handed to the shell's holder,
// and the shell's event and its answer to Ui.takeOpen reach the app. A
// relaunch (t.relaunch) ends this script with the driver's state and the
// snapshot the app saved; the request of the relaunch goes to the shell's
// holder, which offers it to the next script before the app runs, and the
// next script resumes the run. The result is posted as `test` events
// through the shell's developer-tools channel.
;(function (global) {
  'use strict'

  var real = __wearHost
  // The engine's clock, before trace.js replaces Date.
  var EngineDate = global.Date
  // Above the ids of the bootstrap's timers, which count from 1 for each script.
  var TURN_TIMER = 2000000000
  // A result is posted in parts of at most this many characters, each well
  // under the size of a body the dev server takes.
  var PART = 32000
  var run = global.__wearTestRun
  var queue = []
  var turnPending = false
  var inTurn = false
  var ended = false
  // Renders handed to the real shell whose answer has not arrived, by callback id.
  var drawing = {}
  var waiting = 0
  // Open requests of the scenario (t.open) handed to the real shell, whose
  // Ui event open has not arrived; and events that arrived, whose
  // Ui.takeOpen goes to the real shell.
  var opening = 0
  var taking = 0

  // The Wear OS shell's host function is a host object without apply.
  function callReal(args) {
    switch (args.length) {
      case 1:
        return real(args[0])
      case 2:
        return real(args[0], args[1])
      case 3:
        return real(args[0], args[1], args[2])
      case 4:
        return real(args[0], args[1], args[2], args[3])
      case 5:
        return real(args[0], args[1], args[2], args[3], args[4])
      default:
        return real(args[0], args[1], args[2], args[3], args[4], args[5])
    }
  }

  function requestTurn() {
    if (turnPending || ended) return
    turnPending = true
    real('timer.set', JSON.stringify({ id: TURN_TIMER, ms: 0, repeat: false }))
  }

  // The script's host operations wait in the queue for a turn.
  global.__wearHost = function () {
    var item = []
    for (var i = 0; i < arguments.length; i++) item.push(arguments[i])
    queue.push(item)
    requestTurn()
    return null
  }

  // Without the developer tools' transport the app's hook starts no flush
  // timer, as in a run on Node; the harness posts through the real shell.
  delete global.__wearDevtoolsTransport
  // The app starts fresh, as on Node: a snapshot the shell offered the
  // reloaded script (the place the app saved when it left the front) stays
  // unused. The open request the shell offered is the driver's to use: the
  // request of a relaunch, which the script before this one handed to the
  // shell's holder.
  global.__conformanceOffered = global.__WEAR_OPEN__
  delete global.__WEAR_RESTORE__
  delete global.__WEAR_OPEN__

  // An entry point the shell calls by name. The function the app installs
  // under it is called from a turn; a call of the shell outside a turn is
  // dropped unless `take` takes it, which it sees in a turn as well.
  function gate(name, take) {
    // What bootstrap.js defined already (__wearFetchDone, __wearRestore), or
    // what the app installs later through the setter.
    var installed = global[name]
    function gated() {
      var taken = take !== undefined && take(arguments)
      if (!inTurn && !taken) return undefined
      return installed.apply(global, arguments)
    }
    Object.defineProperty(global, name, {
      configurable: true,
      get: function () {
        return typeof installed === 'function' ? gated : installed
      },
      set: function (value) {
        installed = value
      },
    })
  }
  // The answer of a render handed to the shell ends its wait, whenever the
  // shell gives it: later, or within the call that handed it the render.
  gate('__wearNativeResponse', function (args) {
    if (drawing[args[0]] !== true) return false
    delete drawing[args[0]]
    waiting--
    requestTurn()
    return true
  })
  // The shell's Ui event open of a request the scenario handed it.
  gate('__wearNativeEvent', function (args) {
    if (opening === 0 || args[0] !== 'Ui' || args[1] !== 'open') return false
    opening--
    waiting--
    taking++
    requestTurn()
    return true
  })
  gate('__wearFetchDone')
  gate('__wearRestore')

  function report(result) {
    ended = true
    var text = JSON.stringify(result)
    var parts = Math.max(1, Math.ceil(text.length / PART))
    for (var i = 0; i < parts; i++) {
      var event = {
        type: 'test',
        at: new EngineDate().getTime(),
        run: run,
        part: i,
        of: parts,
        text: text.slice(i * PART, (i + 1) * PART),
      }
      real('devchannel.post', JSON.stringify([event]))
    }
  }

  // One argument of a conformance.call, from its two-character kind.
  function decode(text) {
    var value = String(text).slice(2)
    switch (String(text).slice(0, 2)) {
      case 's:':
        return value
      case 'n:':
        return Number(value)
      case 'b:':
        return value === '1'
      default:
        return undefined
    }
  }

  function describe(error) {
    return error && error.message !== undefined
      ? (error.name || 'Error') + ': ' + error.message
      : String(error)
  }

  // A call of a global as a shell makes it: a name that is not a function is skipped.
  function callGlobal(name, args) {
    var fn = global[name]
    if (typeof fn !== 'function') return undefined
    try {
      fn.apply(global, args)
      return undefined
    } catch (error) {
      return describe(error)
    }
  }

  // A call of the driver: its failure ends the run.
  function driver(name, args) {
    var error = callGlobal(name, args)
    if (error !== undefined) report({ status: 'fail', message: name + ': ' + error })
  }

  function handle(op) {
    var name = op[0]
    if (name === 'conformance.call') {
      var error = callGlobal(op[1], op.slice(2).map(decode))
      if (error !== undefined) driver('__conformanceHost', ['conformance.error', error])
    } else if (name === 'conformance.done') {
      report({ status: 'done', transcript: op[1] })
    } else if (name === 'conformance.fail') {
      report({ status: 'fail', message: op[1] })
    } else if (name === 'conformance.restart') {
      // The request of the relaunch goes to the shell's holder now, which
      // offers it to the next script before the app runs; a late one is
      // handed to the holder by that script after its first render.
      var state = JSON.parse(op[1])
      if (typeof state.open === 'string' && state.late !== true) real('devchannel.open', state.open)
      report({ status: 'relaunch', state: op[1], snapshot: op[2] || '' })
    } else if (name === 'conformance.open') {
      // A request of the scenario goes to the shell's holder, as a source of
      // the shell submits one; the turn waits for the shell's event.
      opening++
      waiting++
      real('devchannel.open', op[1])
    } else {
      var takes = name === 'bridge' && op[2] === 'Ui' && op[3] === 'takeOpen' && taking > 0
      if (takes) taking--
      if (takes || (name === 'bridge' && op[2] === 'Ui' && op[3] === 'render')) {
        drawing[op[1]] = true
        waiting++
        callReal(op)
      } else if (name === 'console') {
        // The app's lines also reach the shell's log.
        callReal(op)
      }
      driver('__conformanceHost', op)
    }
  }

  function turn() {
    turnPending = false
    if (ended) return
    if (queue.length === 0) {
      if (waiting > 0) return
      driver('__conformanceIdle', [])
      if (!ended && queue.length === 0) {
        report({ status: 'fail', message: 'the scenario did not finish' })
      }
      return
    }
    handle(queue.shift())
    if (queue.length > 0 || waiting === 0) requestTurn()
  }

  var fire = global.__wearTimerFire
  global.__wearTimerFire = function (id) {
    if (id !== TURN_TIMER) return fire(id)
    inTurn = true
    try {
      turn()
    } finally {
      inTurn = false
    }
  }

  // The driver leaves the answer of a render to the real shell.
  global.__conformanceDevice = true
  requestTurn()
})(globalThis)
