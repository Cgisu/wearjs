// wear.js runtime prelude. Runs before app code inside the shell's JS engine.
;(function (global) {
  'use strict'

  global.WEAR_PLATFORM = '__WEAR_TOKEN_PLATFORM__'
  // The plugin bridge. A request is four strings: the callback id, the
  // plugin, the method and the arguments as JSON text, handed to the plugin's
  // handler as they arrive. The shell answers through
  // __wearNativeResponse(callbackId, dataJson, errorCode, errorMessage), a
  // failure being an answer whose errorCode is a string.
  global.__WEAR_TOKEN_BRIDGE_GLOBAL__ = {
    // The bridge protocol the shell speaks; @wearjs/core starts only when it
    // equals its own.
    version: __WEAR_TOKEN_BRIDGE_VERSION__,
    postMessage: function (callbackId, plugin, method, argsJson) {
      __wearHost('bridge', callbackId, plugin, method, argsJson)
    },
    // Called by @wearjs/core when the script speaks another version of a
    // protocol, so that the shell shows its mismatch screen. This operation
    // keeps its shape in every bridge version.
    incompatible: function (protocol, scriptVersion) {
      __wearHost('incompatible', protocol, scriptVersion)
    },
  }

  // ---- snapshot restore ----
  // The snapshot a shell kept for a relaunch, offered before the app runs.
  global.__wearRestore = function (text) {
    try {
      global.__WEAR_RESTORE__ = JSON.parse(text)
    } catch (ignored) {}
  }

  // ---- open request ----
  // The request to open the app at a screen that the shell held when the app
  // was about to run (a tap on a notification, for one), offered after the
  // snapshot and before the app runs. It stays text: the app checks it.
  global.__wearOpen = function (text) {
    global.__WEAR_OPEN__ = String(text)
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
  // Each line carries the level the developer tools give the method, except
  // `info`, the level of `log` and `info`, which carries none.
  global.console = {
    debug: function () {
      __wearHost('console', 'debug: ' + joinArgs(arguments))
    },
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
      // Reported as the runtime reports a handler's error (@wearjs/core):
      // "[wear] timer callback: <name>: <message>" and the stack on the
      // console, and an error event in a development build.
      if (typeof global.__wearReportError === 'function') {
        global.__wearReportError(error, 'timer callback')
      } else {
        // An Error prints with its name, its message and its stack (joinArgs).
        console.error('timer error:', error)
      }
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

  // ---- Promise.allSettled (Wear OS) ----
  // Rhino 1.7.15.1 gives a rejected entry of Promise.allSettled the status
  // ' rejected', with a leading space. On Wear OS the engine's function is
  // wrapped, and the entries it settles with carry the status 'rejected'.
  var EnginePromise = global.Promise
  var allSettledProperty =
    typeof EnginePromise === 'function' &&
    Object.getOwnPropertyDescriptor(EnginePromise, 'allSettled')
  if (
    global.WEAR_PLATFORM === 'wearos' &&
    allSettledProperty &&
    typeof allSettledProperty.value === 'function'
  ) {
    var engineAllSettled = allSettledProperty.value
    var fixStatuses = function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i] && entries[i].status === ' rejected') entries[i].status = 'rejected'
      }
      return entries
    }
    allSettledProperty.value = function allSettled(iterable) {
      return engineAllSettled.call(this, iterable).then(fixStatuses)
    }
    Object.defineProperty(EnginePromise, 'allSettled', allSettledProperty)
  }
})(globalThis)
