// The functions the limits scenario calls. Evaluated as an app file of a run
// whose harness lowers the time limit of an entry; ES5.
;(function (global) {
  'use strict'

  var links = 0

  global.keep = function (value) {
    global.kept = value
  }
  global.spin = function () {
    for (;;) {
      // runs until the limit stops it
    }
  }
  global.spinInAJob = function () {
    Promise.resolve().then(function () {
      for (;;) {
        // runs until the limit stops it
      }
    })
  }
  // Jobs that keep queueing the next one. The chain stops once the driver
  // has recorded the error of the entry that started it: on QuickJS a job
  // still queued at the limit runs in the next entry, which is the driver's.
  global.chain = function () {
    var started = global.__conformanceErrorCount
    var link = function () {
      if (global.__conformanceErrorCount !== started) return
      links++
      Promise.resolve().then(link)
    }
    link()
  }
  global.keepLinks = function () {
    global.kept = links > 1
  }
  global.recurse = function (n) {
    return global.recurse(n + 1) + 1
  }
})(globalThis)
