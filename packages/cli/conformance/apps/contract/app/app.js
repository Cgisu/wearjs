/* global setTimeout, setInterval, clearInterval, fetch, console */
// The runtime contract, case by case: the scenario sends a `Contract` event
// that names a case, and the app reports what it saw through the
// `Contract.report` plugin call, which the transcript records.
import {
  UnimplementedError,
  WearError,
  createNativeBridge,
  getBridge,
  getPlatform,
  registerPlugin,
} from '@wearjs/core'
import { defineApp, WButton, WList, WMetric, WScreen } from '@wearjs/ui'

const bridge = getBridge()

const report = (name, value) => {
  bridge.call('Contract', 'report', { name, value }).catch(() => undefined)
}

/** What a rejection carried, in terms every engine agrees on. */
const describe = error => ({
  wearError: error instanceof WearError,
  error: error instanceof Error,
  name: error && error.name,
  code: error && error.code,
  plugin: error && error.plugin,
  method: error && error.method,
})

const codes = text => {
  const out = []
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i))
  return out.join(',')
}

// Text that must cross the boundary unchanged in either direction.
export const TEXT = '"\'\\\n\r  a\u0000b</script>😀'

const cases = {
  // A call answered with data resolves with the parsed data.
  resolve: () =>
    bridge.call('Contract', 'echo', { text: 'plain' }).then(
      data => report('resolve', data),
      error => report('resolve', describe(error)),
    ),
  // A failure rejects with a WearError that names the code, plugin and method.
  failure: () =>
    bridge.call('Contract', 'fail').then(
      () => report('failure', 'resolved'),
      error => report('failure', describe(error)),
    ),
  // A code outside the table rejects as INVALID_RESPONSE.
  unknownCode: () =>
    bridge.call('Contract', 'unknownCode').then(
      () => report('unknownCode', 'resolved'),
      error => report('unknownCode', describe(error)),
    ),
  // Data that is not JSON rejects as INVALID_RESPONSE.
  malformed: () =>
    bridge.call('Contract', 'malformed').then(
      () => report('malformed', 'resolved'),
      error => report('malformed', describe(error)),
    ),
  // A call nobody answers rejects with TIMEOUT once its time has passed.
  timeout: () =>
    bridge.call('Contract', 'never', {}, { timeoutMs: 500 }).then(
      () => report('timeout', 'resolved'),
      error => report('timeout', describe(error)),
    ),
  // A call that waits for its answer as long as the shell takes.
  held: () =>
    bridge.call('Contract', 'never').then(
      data => report('held', data),
      error => report('held', describe(error)),
    ),
  // The time and the random numbers the app reads: Date in each of its forms
  // that reads the current time, and Math.random.
  clock: () =>
    report('clock', {
      now: Date.now(),
      iso: new Date().toISOString(),
      same: new Date(Date.now()).getTime() === Date.now(),
      isDate: new Date() instanceof Date,
      called: typeof Date(),
      parsed: Date.parse('2026-01-02T03:04:05Z'),
      random: Math.round(Math.random() * 1e6),
    }),
  // A plugin with only a development implementation cannot be used on a watch.
  devOnly: () => {
    try {
      registerPlugin('DevOnly', { dev: () => ({}) })
      report('devOnly', 'registered')
    } catch (error) {
      report('devOnly', { ...describe(error), unimplemented: error instanceof UnimplementedError })
    }
  },
  // A shell of another bridge version: the shell is told, and the bridge is not made.
  mismatch: () => {
    const name = getPlatform() === 'wearos' ? 'WearAndroidBridge' : 'WearWatchosBridge'
    const real = globalThis[name]
    const other = {
      version: real.version + 1,
      postMessage: real.postMessage,
      incompatible: real.incompatible,
    }
    try {
      createNativeBridge({ [name]: other }, getPlatform())
      report('mismatch', 'created')
    } catch (error) {
      report('mismatch', describe(error))
    }
  },
  // Timers: order of two due at the same time, an interval stopped after
  // three runs, and a callback that throws.
  timers: () => {
    const fired = []
    setTimeout(() => fired.push('b'), 20)
    setTimeout(() => fired.push('a'), 10)
    setTimeout(() => fired.push('c'), 20)
    let runs = 0
    const interval = setInterval(() => {
      runs++
      fired.push(`interval ${runs}`)
      if (runs === 3) clearInterval(interval)
    }, 15)
    setTimeout(() => {
      throw new Error('thrown by a timer')
    }, 30)
    setTimeout(() => report('timers', fired), 100)
  },
  // fetch: a JSON answer, a refusal, and a body that is not JSON.
  fetch: () => {
    const results = {}
    const done = () => {
      if (Object.keys(results).length === 3) report('fetch', results)
    }
    fetch('https://api.example.com/item')
      .then(response =>
        response.json().then(body => {
          results.json = { ok: response.ok, status: response.status, body }
        }),
      )
      .catch(error => {
        results.json = describe(error)
      })
      .then(done)
    fetch('http://insecure.example.com/')
      .then(() => {
        results.refused = 'resolved'
      })
      .catch(error => {
        results.refused = { error: error instanceof Error, message: error.message }
      })
      .then(done)
    fetch('https://api.example.com/text')
      .then(response => response.json())
      .then(() => {
        results.invalid = 'parsed'
      })
      .catch(error => {
        results.invalid = { name: error.name }
      })
      .then(done)
  },
  // Promise.allSettled: the status of each entry, and the reason of the rejected one.
  allSettled: () =>
    Promise.allSettled([Promise.resolve('ok'), Promise.reject(new Error('no'))]).then(entries =>
      report('allSettled', {
        statuses: entries.map(entry => entry.status),
        value: entries[0].value,
        reason: entries[1].reason && entries[1].reason.message,
      }),
    ),
  // Text from the script to the shell: the arguments of a call and a console line.
  textOut: () => {
    bridge.call('Contract', 'textArgs', { text: TEXT }).catch(() => undefined)
    console.log(TEXT)
  },
  // Each console method the developer tools give a level.
  consoleLevels: () => {
    console.debug('level', 'debug')
    console.info('level info')
    console.warn('level warn')
    console.error('level error')
  },
  // Text through a call's answer, an event and a fetch body.
  text: () => {
    bridge.call('Contract', 'text').then(data => {
      report('textAnswer', { same: data.text === TEXT, length: data.text.length })
    })
    fetch('https://api.example.com/text-body')
      .then(response => response.text())
      .then(body => report('textFetch', { same: body === TEXT, codes: codes(body) }))
  },
}

bridge.addListener('Contract', 'run', data => {
  const run = cases[data.case]
  if (run) run()
  else report('unknownCase', data.case)
})
bridge.addListener('Contract', 'text', data => {
  report('textEvent', { same: data.text === TEXT, length: data.text.length })
})

// Screens for navigation, store updates, the snapshot a relaunch restores,
// and open requests, which reach the detail screen only.
const app = defineApp({
  state: { count: 0, picked: '' },
  restore: true,
  screens: {
    home: ({ state, set, navigate }) =>
      WScreen({
        title: 'Contract',
        body: [
          WMetric({ label: 'Count', value: state.count }),
          WButton({ label: 'Add', onTap: () => set({ count: state.count + 1 }) }),
          WButton({ label: 'Same', onTap: () => set({ count: state.count }) }),
          WList({
            items: [
              { id: 'one', label: 'One' },
              { id: 'two', label: 'Two' },
            ],
            onSelect: id => {
              set({ picked: id })
              navigate('detail', { id })
            },
          }),
        ],
      }),
    detail: {
      render: ({ params, state }) =>
        WScreen({
          title: `Detail ${params.id}`,
          body: [WMetric({ label: 'Picked', value: state.picked })],
        }),
      open: raw => (raw.id === 'one' || raw.id === 'two' ? { id: raw.id } : undefined),
    },
  },
})

app.start()
