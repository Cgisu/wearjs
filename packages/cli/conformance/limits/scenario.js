/* global __scenario */
// The limits of an entry, with the time limit lowered by the harness: a
// script file and a called function that run past it, a promise job that
// does, a chain of jobs that keep queueing the next one, and recursion
// without end. Each ends with an error and the next entry works. The
// limit's message is the same on each engine; the depth error's text is the
// engine's own. Node has no limits, so this run is for the engines only.
;(function (global) {
  'use strict'

  var LIMIT = 'script exceeded the 10 second execution limit'

  var lastError = function (t) {
    var errors = t.errors()
    return errors.length > 0 ? errors[errors.length - 1] : null
  }

  __scenario({
    name: 'limits',
    steps: [
      function (t) {
        // spin.js, an app file of this run, ran past the limit.
        t.note('scriptFile', lastError(t))
        t.call('spin')
      },
      function (t) {
        t.note('call', lastError(t))
        t.call('keep', 'after the call')
      },
      function (t) {
        t.note('usableAfterCall', global.kept === 'after the call')
        t.call('spinInAJob')
      },
      function (t) {
        t.note('job', lastError(t))
        t.call('chain')
      },
      function (t) {
        t.note('chain', lastError(t))
        t.call('keepLinks')
      },
      function (t) {
        t.note('chainRan', global.kept === true)
        t.call('recurse', 0)
      },
      function (t) {
        var error = lastError(t)
        t.note('recursion', error !== null && error !== LIMIT)
        t.call('keep', 'after the recursion')
      },
      function (t) {
        t.note('usableAfterRecursion', global.kept === 'after the recursion')
        t.note('errors', t.errors().length)
      },
    ],
  })
})(globalThis)
