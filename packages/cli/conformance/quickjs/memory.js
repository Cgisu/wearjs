/* global __scenario */
// QuickJS only: the app file of this run allocates until the engine's memory
// limit stops it. The entry fails with the out-of-memory message, and the
// next entry works.
;(function () {
  'use strict'
  __scenario({
    name: 'memory',
    steps: [
      function (t) {
        var errors = t.errors()
        t.note('outOfMemory', errors.length === 1 && errors[0].indexOf('out of memory') >= 0)
        var text = new Array(1001).join('y')
        t.note('usable', text.length)
      },
    ],
  })
})()
