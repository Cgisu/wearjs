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
  // Jobs that keep queueing the next one without end. The limit of the entry
  // that started them stops them, and the job still queued then is dropped.
  global.chain = function () {
    var link = function () {
      links++
      Promise.resolve().then(link)
    }
    link()
  }
  global.chainLinks = function () {
    return links
  }
  global.recurse = function (n) {
    return global.recurse(n + 1) + 1
  }
})(globalThis)
