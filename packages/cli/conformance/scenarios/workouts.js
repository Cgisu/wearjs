/* global __scenario */
// examples/workouts: the log restored from storage, a workout finished and
// saved, a haptic that fails and is ignored, a toggle that changes state and
// one that does not. The failure of Haptics.play is the entry
// `unsupportedMethod` of HAPTICS_FAILURES (@wearjs/plugin-haptics) as a
// shell answers it; conformance.spec.ts checks it against the table.
;(function () {
  'use strict'

  var byLabel = function (label) {
    return function (node) {
      return node.label === label
    }
  }

  __scenario({
    name: 'workouts',
    plugins: {
      'Storage.get': { ok: { value: '["run"]' } },
      'Storage.set': function (args, t) {
        t.note('saved', args.value)
        return { ok: {} }
      },
      'Haptics.play': {
        fail: ['NOT_IMPLEMENTED', 'Haptics.play is not supported'],
        table: 'Haptics.unsupportedMethod',
      },
    },
    steps: [
      function (t) {
        t.expect(t.render().screen.title === 'Workouts', 'the first screen')
        t.note('done', t.find('metric').value)
        t.select(t.find('list'), 'swim')
      },
      function (t) {
        t.expect(t.render().depth === 1 && t.render().canGoBack === true, 'pushed')
        t.note('title', t.render().screen.title)
        t.tap(t.find('button', byLabel('Finish')))
      },
      function (t) {
        t.expect(t.render().depth === 0, 'Finish goes back')
        t.note('done', t.find('metric').value)
        t.change(t.find('toggle'), 'false')
      },
      function (t) {
        t.note('details', t.find('toggle').value)
        t.note('renders', t.renders().length)
        t.change(t.find('toggle'), 'false')
      },
      function (t) {
        t.note('rendersAfterSameValue', t.renders().length)
        t.select(t.find('list'), 'yoga')
      },
      function (t) {
        t.back()
      },
      function (t) {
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
        t.devtoolsCommand({
          type: 'emitPluginEvent',
          plugin: 'Ui',
          event: 'action',
          data: { handlerId: t.find('list').onSelect, value: 'run', renderId: t.render().renderId },
        })
      },
      function (t) {
        if (t.dev()) t.advance(100)
      },
    ],
  })
})()
