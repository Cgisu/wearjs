// wear.js runtime prelude. Runs before app code inside the shell's JS engine.
;(function (global) {
  'use strict'

  global.WEAR_PLATFORM = '__WEAR_TOKEN_PLATFORM__'
  // The bridge protocol this shell speaks: __wearNativeResponse(callbackId,
  // dataJson, errorMessage, errorCode), with the code on errors only.
  global.__wearBridgeVersion = __WEAR_TOKEN_BRIDGE_VERSION__
  global.__WEAR_TOKEN_BRIDGE_GLOBAL__ = {
    postMessage: function (message) {
      __wearHost('bridge', message)
    },
  }

  // ---- console ----
  function joinArgs(args) {
    var parts = []
    for (var i = 0; i < args.length; i++) {
      var value = args[i]
      if (value instanceof Error) {
        // JSON.stringify(new Error('x')) is '{}': print the useful parts.
        parts.push(
          (value.name || 'Error') + ': ' + value.message + (value.stack ? '\n' + value.stack : ''),
        )
      } else if (typeof value === 'object' && value !== null) {
        try {
          parts.push(JSON.stringify(value))
        } catch (ignored) {
          parts.push(String(value))
        }
      } else {
        parts.push(String(value))
      }
    }
    return parts.join(' ')
  }
  global.console = {
    log: function () {
      __wearHost('console', joinArgs(arguments))
    },
    warn: function () {
      __wearHost('console', 'warn: ' + joinArgs(arguments))
    },
    error: function () {
      __wearHost('console', 'error: ' + joinArgs(arguments))
    },
    info: function () {
      __wearHost('console', joinArgs(arguments))
    },
  }

  // ---- timers (backed by native Timer via __wearHost) ----
  var timerNextId = 1
  var timerCallbacks = {}
  function schedule(fn, ms, repeat) {
    var id = timerNextId++
    timerCallbacks[id] = { fn: fn, repeat: repeat }
    __wearHost('timer.set', JSON.stringify({ id: id, ms: ms || 0, repeat: repeat }))
    return id
  }
  global.setTimeout = function (fn, ms) {
    return schedule(fn, ms, false)
  }
  global.setInterval = function (fn, ms) {
    return schedule(fn, ms, true)
  }
  global.clearTimeout = function (id) {
    if (timerCallbacks[id]) {
      delete timerCallbacks[id]
      __wearHost('timer.clear', String(id))
    }
  }
  global.clearInterval = global.clearTimeout
  global.__wearTimerFire = function (id) {
    var entry = timerCallbacks[id]
    if (!entry) return
    if (!entry.repeat) delete timerCallbacks[id]
    try {
      entry.fn()
    } catch (error) {
      console.error('timer error:', error && error.message)
    }
  }

  // ---- fetch (backed by native URLSession via __wearHost) ----
  var fetchNextId = 1
  var fetchPending = {}
  // Header values are text, as a browser's Headers makes them: a number or a
  // boolean is sent as its string, and an undefined or null value is left out.
  function headerText(headers) {
    var out = {}
    if (headers && typeof headers === 'object') {
      for (var name in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, name) && headers[name] != null) {
          out[name] = String(headers[name])
        }
      }
    }
    return out
  }
  global.fetch = function (url, options) {
    options = options || {}
    return new Promise(function (resolve, reject) {
      var id = fetchNextId++
      fetchPending[id] = { resolve: resolve, reject: reject }
      __wearHost(
        'fetch',
        JSON.stringify({
          id: id,
          url: String(url),
          method: options.method || 'GET',
          headers: headerText(options.headers),
          body: typeof options.body === 'string' ? options.body : undefined,
        }),
      )
    })
  }
  global.__wearFetchDone = function (id, status, body, errorMessage) {
    var pending = fetchPending[id]
    if (!pending) return
    delete fetchPending[id]
    if (errorMessage) {
      pending.reject(new Error(errorMessage))
      return
    }
    pending.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      text: function () {
        return Promise.resolve(body)
      },
      json: function () {
        try {
          return Promise.resolve(JSON.parse(body))
        } catch (error) {
          return Promise.reject(error)
        }
      },
    })
  }
})(globalThis)
