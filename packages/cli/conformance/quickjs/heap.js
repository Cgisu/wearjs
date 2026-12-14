/* global __wearHost, __heapAnswers */
// QuickJS only: the scripted shell of a heap run, in place of the driver.
// It opens the first item of the first screen's list and goes back, over and
// over, and reads the bytes in use in the engine's heap on the first screen
// after each count of `CYCLES`. The driver keeps every render and call for
// the steps of a scenario; this one keeps nothing, so what grows is the
// app's and the runtime's.
;(function (global) {
  'use strict'

  var CYCLES = [0, 100, 300]

  var samples = []
  var cycles = 0
  // Of the last render: its id, its depth and the handler of its first list.
  var screen = null
  // Set by an action, cleared by the render that follows it.
  var waiting = false
  var reading = false
  var timers = {}

  function call(name, first, second, third) {
    var payloads = ['conformance.call', name, 's:' + first, second]
    if (third !== undefined) payloads.push(third)
    __wearHost.apply(null, payloads)
  }

  function act(handlerId, value) {
    waiting = true
    var payload = { handlerId: handlerId, renderId: screen.renderId, value: value }
    call('__wearNativeEvent', 'Ui', 's:action', 's:' + JSON.stringify(payload))
  }

  function firstList(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].type === 'list' && nodes[i].onSelect) return nodes[i]
    }
    return undefined
  }

  global.__conformanceHost = function (op, a, b, c, d) {
    if (op === 'bridge') {
      var key = b + '.' + c
      if (key === 'Ui.render') {
        var render = JSON.parse(d)
        var list = firstList(render.screen.body)
        screen = {
          renderId: render.renderId,
          depth: render.depth,
          handler: list && list.onSelect,
          item: list && list.items[0].id,
        }
        waiting = false
      } else if (b !== 'Ui' && !(key in __heapAnswers)) {
        __wearHost('conformance.fail', 'no answer for ' + key)
        return
      }
      var answer = __heapAnswers[key]
      call('__wearNativeResponse', a, answer === undefined ? 'u:' : 's:' + JSON.stringify(answer))
    } else if (op === 'timer.set') {
      var spec = JSON.parse(a)
      if (!(spec.ms > 0)) timers[spec.id] = true
    } else if (op === 'timer.clear') {
      delete timers[a]
    } else if (op === 'conformance.error' || op === 'conformance.rejection') {
      __wearHost('conformance.fail', a)
    }
  }

  global.__conformanceHeap = function (bytes, micros) {
    reading = false
    samples.push({ cycles: cycles, bytes: bytes, micros: micros })
  }

  global.__conformanceIdle = function () {
    for (var id in timers) {
      delete timers[id]
      __wearHost('conformance.call', '__wearTimerFire', 'n:' + id)
      return
    }
    if (screen === null || waiting || reading) {
      __wearHost('conformance.fail', 'nothing was drawn after cycle ' + cycles)
    } else if (screen.depth > 0) {
      cycles++
      act('__back')
    } else if (cycles === CYCLES[samples.length]) {
      reading = true
      __wearHost('conformance.heap')
    } else if (samples.length === CYCLES.length) {
      __wearHost('conformance.done', JSON.stringify(samples))
    } else {
      act(screen.handler, screen.item)
    }
  }
})(globalThis)
