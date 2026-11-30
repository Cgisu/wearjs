/**
 * bootstrap.js — evaluated in the shell's JS engine (QuickJS on watchOS,
 * Rhino on Wear OS) before app code. Provides the small web-standard
 * surface @wearjs packages expect, all multiplexed through the single
 * native funnel `__wearHost(op, payload)`. One template, both shells —
 * only the platform name and bridge global differ.
 */
export const makeBootstrapJs = (platform: 'watchos' | 'wearos'): string => {
  const bridgeGlobal = platform === 'watchos' ? 'WearWatchosBridge' : 'WearAndroidBridge'
  return `// wear.js runtime prelude. Runs before app code inside the shell's JS engine.
;(function (global) {
  'use strict'

  global.WEAR_PLATFORM = '${platform}'
  global.${bridgeGlobal} = {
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
          (value.name || 'Error') + ': ' + value.message + (value.stack ? '\\n' + value.stack : ''),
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
          headers: options.headers || {},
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
`
}

/** Starter Glance app written by `wear init` into `<appDir>/app.js`. */
export const starterAppJs = `import { defineApp, screen, metric, list, button, progressRing } from '@wearjs/ui'

const app = defineApp({
  state: {
    heartRate: 72,
    goal: 0.65,
  },
  screens: {
    home: ({ state, navigate }) =>
      screen({
        title: 'Workouts',
        body: [
          metric({ label: 'Heart rate', value: state.heartRate, unit: 'bpm', color: 'accent' }),
          progressRing({ value: state.goal, label: 'Daily goal', color: 'positive' }),
          list({
            items: [
              { id: 'run', label: 'Outdoor Run' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            // Hand the tapped workout to the detail screen as a route param —
            // no need to stash it in global state.
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params }) =>
      screen({
        title: 'Workout',
        body: [
          metric({ label: 'Selected', value: params.workout ?? '-' }),
          button({ label: 'Done', onTap: () => app.back(), role: 'primary' }),
        ],
      }),
  },
})

app.start()
`
