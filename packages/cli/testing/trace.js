// What a scripted run reads instead of the machine: a Date whose current
// time is a virtual clock, and a seeded generator for Math.random. It runs
// inside the engine under test, before driver.js, and is ES5 so that it runs
// unchanged in QuickJS, in Rhino and in Node.
;(function (global) {
  'use strict'

  /**
   * A Date constructor that takes the current time from `now()`: `new Date()`,
   * `Date()` and `Date.now()`. Every other form is the engine's: `new Date(ms)`,
   * `new Date(text)`, the fields form, `Date.parse`, `Date.UTC` and the
   * prototype, which it shares, so `instanceof Date` holds for every date.
   */
  function virtualDate(EngineDate, now) {
    // The constructor returns the engine's object, so dates are the engine's.
    var VirtualDate = function Date(a, b, c, d, e, f, g) {
      if (!(this instanceof VirtualDate)) return new EngineDate(now()).toString()
      switch (arguments.length) {
        case 0:
          return new EngineDate(now())
        case 1:
          return new EngineDate(a)
        case 2:
          return new EngineDate(a, b)
        case 3:
          return new EngineDate(a, b, c)
        case 4:
          return new EngineDate(a, b, c, d)
        case 5:
          return new EngineDate(a, b, c, d, e)
        case 6:
          return new EngineDate(a, b, c, d, e, f)
        default:
          return new EngineDate(a, b, c, d, e, f, g)
      }
    }
    VirtualDate.prototype = EngineDate.prototype
    VirtualDate.now = function now_() {
      return now()
    }
    VirtualDate.parse = EngineDate.parse
    VirtualDate.UTC = EngineDate.UTC
    Object.defineProperty(EngineDate.prototype, 'constructor', {
      value: VirtualDate,
      writable: true,
      configurable: true,
      enumerable: false,
    })
    return VirtualDate
  }

  // The low 32 bits of a * b, without Math.imul.
  function multiply(a, b) {
    var high = ((a >>> 16) * b) & 0xffff
    return ((a & 0xffff) * b + high * 0x10000) | 0
  }

  /**
   * A 32-bit generator (mulberry32) that starts from `state`. `next()` returns
   * a number in [0, 1); `state()` is what a later generator starts from to go
   * on with the same sequence.
   */
  function seededRandom(state) {
    var t = state | 0
    return {
      next: function () {
        t = (t + 0x6d2b79f5) | 0
        var r = multiply(t ^ (t >>> 15), t | 1)
        r = (r + multiply(r ^ (r >>> 7), r | 61)) ^ r
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296
      },
      state: function () {
        return t
      },
    }
  }

  global.__wearTrace = { virtualDate: virtualDate, seededRandom: seededRandom }
})(globalThis)
