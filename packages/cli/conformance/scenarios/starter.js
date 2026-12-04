/* global __scenario */
// The JavaScript starter that `wear init` writes: first render, a push with
// a route parameter, the reserved back action, a stale action and the
// lifecycle. It calls no plugin.
;(function () {
  'use strict'

  var byLabel = function (label) {
    return function (node) {
      return node.label === label
    }
  }

  __scenario({
    name: 'starter',
    steps: [
      function (t) {
        t.expect(t.renders().length === 1, 'one render before any action')
        t.expect(t.render().screen.title === 'Workouts', 'the first screen')
        t.note('heartRate', t.find('metric').value)
        t.select(t.find('list'), 'swim')
      },
      function (t) {
        t.expect(t.render().depth === 1 && t.render().canGoBack === true, 'pushed')
        t.note('selected', t.find('metric').value)
        // An action from the first render: its screen is covered, so it is dropped.
        t.action(t.renders()[0].screen.body[2].onSelect, 'run', t.renders()[0].renderId)
      },
      function (t) {
        t.note('rendersAfterStale', t.renders().length)
        t.back()
      },
      function (t) {
        t.expect(t.render().depth === 0 && t.render().canGoBack === false, 'back at the root')
        t.select(t.find('list'), 'run')
      },
      function (t) {
        t.tap(t.find('button', byLabel('Done')))
      },
      function (t) {
        t.expect(t.render().depth === 0, 'Done goes back')
        t.phase('active')
      },
      function (t) {
        t.phase('inactive')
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
        // A command of the tools reaches the app as a native event would.
        t.devtoolsCommand({
          type: 'emitPluginEvent',
          plugin: 'Ui',
          event: 'action',
          data: {
            handlerId: t.find('list').onSelect,
            value: 'swim',
            renderId: t.render().renderId,
          },
        })
      },
      function (t) {
        if (t.dev()) t.advance(100)
      },
    ],
  })
})()
