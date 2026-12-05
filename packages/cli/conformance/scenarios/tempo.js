/* global __scenario */
// examples/tempo: a coached run with every plugin answering. The plan
// screen, the run with its workout and sensors, a step count and a heart
// rate as native events, a lap, the summary, and Today afterwards.
//
// The Wear OS shell answers Health.checkPermissions; on watchOS the plugin
// answers it itself. The call is left out of the transcript and answered as
// the plugin answers on watchOS. The extra answer on Wear OS still changes
// the order of later calls, so each bootstrap has a stored transcript of
// its own.
;(function () {
  'use strict'

  var allowed = false

  var byLabel = function (label) {
    return function (node) {
      return node.label === label
    }
  }
  var metric = function (t, label) {
    var node = t.find('metric', byLabel(label))
    return node ? node.value : null
  }
  var texts = function (t) {
    var out = []
    var walk = function (nodes) {
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].type === 'text') out.push(nodes[i].value)
        if (nodes[i].type === 'card') walk(nodes[i].body)
      }
    }
    walk(t.render().screen.body)
    return out
  }

  __scenario({
    name: 'tempo',
    clock: 1767323045000,
    plugins: {
      'Storage.get': { ok: { value: null } },
      'Storage.set': { ok: {} },
      'SecureStorage.get': { ok: { value: null } },
      'Speech.getAvailability': { ok: { speech: true, sound: true } },
      'Speech.speak': function (args, t) {
        t.note('spoken', args.text)
        return { ok: { completed: true } }
      },
      'Speech.stop': { ok: {} },
      'Speech.playTones': { ok: {} },
      'SignIn.getAvailability': { ok: { platform: true, password: false, web: true } },
      'Sessions.getState': { ok: { active: false } },
      'Health.checkPermissions': function () {
        var state = allowed ? 'granted' : 'prompt'
        return { ok: { heartRate: state, steps: state } }
      },
      'Health.requestPermissions': function () {
        allowed = true
        return { ok: { granted: ['heartRate', 'steps'], daily: [] } }
      },
      'Health.readHeartRate': function () {
        return { ok: { reading: { bpm: 64, timestamp: Date.now(), source: 'measured' } } }
      },
      'Health.startWorkout': { ok: {} },
      'Health.endWorkout': { ok: {} },
      'Health.startUpdates': { ok: {} },
      'Health.stopUpdates': { ok: {} },
      'Haptics.play': { ok: {} },
    },
    unrecorded: ['Health.checkPermissions'],
    steps: [
      function (t) {
        t.expect(t.render().screen.title === 'Tempo', 'Today')
        t.note('heartRate', metric(t, 'Heart rate'))
        t.note('texts', texts(t))
        t.select(
          t.find('list', function (node) {
            return node.items.some(function (item) {
              return item.id === 'easy'
            })
          }),
          'easy',
        )
      },
      function (t) {
        t.expect(t.render().depth === 1, 'the plan is pushed')
        t.note('plan', texts(t)[0])
        t.tap(t.find('button', byLabel('Start')))
      },
      function (t) {
        t.expect(t.render().screen.title === 'Run', 'the run screen')
        t.note('pace', metric(t, 'Pace'))
        // 1500 steps at the 1 m stride, five minutes in: one lap of 1 km.
        t.event('Health', 'sample', {
          metric: 'steps',
          value: 1500,
          timestamp: Date.now() + 300000,
        })
      },
      function (t) {
        t.event('Health', 'sample', { metric: 'heartRate', value: 150, timestamp: Date.now() })
      },
      function (t) {
        t.note('heartRate', metric(t, 'Heart rate'))
        if (!t.dev()) return
        // A command of the tools reaches the plugin's listener as a native event would.
        t.devtoolsCommand({
          type: 'emitPluginEvent',
          plugin: 'Health',
          event: 'sample',
          data: { metric: 'heartRate', value: 140, timestamp: Date.now() },
        })
      },
      function (t) {
        if (t.dev()) t.note('heartRateFromTools', metric(t, 'Heart rate'))
        t.tap(t.find('button', byLabel('Lap')))
      },
      function (t) {
        t.tap(t.find('button', byLabel('End run')))
      },
      function (t) {
        t.expect(t.render().screen.title === 'Done', 'the summary')
        t.expect(t.render().depth === 1, 'the summary replaces the plan and the run')
        t.note('distance', metric(t, 'Distance'))
        t.back()
      },
      function (t) {
        t.expect(t.render().screen.title === 'Tempo', 'back on Today')
        t.note('goal', t.find('progressRing').label)
        t.note('heartRate', metric(t, 'Heart rate'))
        t.phase('active')
      },
      function (t) {
        t.phase('background')
      },
      function (t) {
        t.phase('active')
      },
      function (t) {
        if (t.dev()) t.advance(100)
      },
      function (t) {
        if (!t.dev()) return
        var hello = t.devtools()[0][0]
        t.expect(hello.type === 'hello', 'the first event is hello')
        t.note('hello', {
          protocolVersion: hello.protocolVersion,
          schemaVersion: hello.schemaVersion,
        })
      },
    ],
  })
})()
