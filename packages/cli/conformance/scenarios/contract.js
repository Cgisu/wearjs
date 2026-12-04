/* global __scenario */
// The runtime contract through the bridge, the timers and fetch of
// bootstrap.js, Promise.allSettled, then navigation, store updates and a relaunch from the
// snapshot. The app is packages/cli/conformance/apps/contract.
;(function () {
  'use strict'
  var TEXT = '"\'\\\n\r  a\u0000b</script>😀'

  var run = function (name) {
    return function (t) {
      t.event('Contract', 'run', { case: name })
    }
  }

  __scenario({
    name: 'contract',
    clock: 1767323045000,
    plugins: {
      'Contract.report': function (args, t) {
        t.note(args.name, args.value === undefined ? null : args.value)
        return { ok: {} }
      },
      'Contract.echo': function (args) {
        return { ok: { echoed: args.text } }
      },
      'Contract.fail': { fail: ['UNAVAILABLE', 'Contract.fail failed: as asked'] },
      'Contract.unknownCode': { fail: ['NO_SUCH_CODE', 'what'] },
      'Contract.never': { hold: true },
      'Contract.malformed': { raw: '{not json' },
      'Contract.text': { ok: { text: TEXT } },
      'Contract.textArgs': function (args, t, argsJson) {
        t.note('textArgs', {
          same: argsJson === JSON.stringify({ text: TEXT }),
          length: argsJson.length,
        })
        return { ok: {} }
      },
    },
    fetch: {
      'https://api.example.com/item': { status: 200, body: '{"id":7,"tags":["a","b"]}' },
      'http://insecure.example.com/': { error: 'only https URLs are allowed' },
      'https://api.example.com/text': { status: 200, body: 'not json' },
      'https://api.example.com/text-body': { status: 200, body: TEXT },
    },
    unrecorded: ['Contract.report'],
    steps: [
      function (t) {
        t.expect(t.renders().length === 1, 'one render before any action')
        t.expect(t.render().screen.title === 'Contract', 'the first screen')
        t.expect(t.render().depth === 0 && t.render().canGoBack === false, 'the root')
      },
      run('resolve'),
      run('failure'),
      run('unknownCode'),
      run('devOnly'),
      run('mismatch'),
      function (t) {
        var malformed = t.calls('Contract.never').length
        t.expect(malformed === 0, 'nothing held yet')
        t.event('Contract', 'run', { case: 'timeout' })
      },
      function (t) {
        t.advance(499)
      },
      function (t) {
        t.note('timeoutBefore', t.calls('Contract.report').length)
        t.advance(1)
      },
      run('timers'),
      function (t) {
        t.advance(100)
      },
      run('fetch'),
      run('allSettled'),
      run('text'),
      function (t) {
        t.event('Contract', 'text', { text: TEXT })
      },
      run('textOut'),
      function (t) {
        var lines = t.console()
        t.note('textConsole', lines.length > 0 && lines[lines.length - 1] === TEXT)
        // Names that are not functions are skipped without an error.
        t.call('noSuchFunction', 1)
        t.call('WEAR_PLATFORM')
      },
      function (t) {
        t.note('errorsAfterMissingFunctions', t.errors().length)
      },
      run('consoleLevels'),
      function (t) {
        // The shell's console lines carry the level, info's excepted.
        t.note('consoleLevels', t.console().slice(-4))
      },
      function (t) {
        // An answer the bridge cannot parse.
        t.event('Contract', 'run', { case: 'malformed' })
      },
      // Store updates: one render for a change, none for no change.
      function (t) {
        t.note('rendersBefore', t.renders().length)
        t.tap(t.find('button', byLabel('Add')))
      },
      function (t) {
        t.note('count', t.find('metric').value)
        t.tap(t.find('button', byLabel('Same')))
      },
      function (t) {
        t.note('rendersAfterSame', t.renders().length)
        // An action that names a render the app does not know is dropped.
        t.action(t.find('button', byLabel('Add')).onTap, undefined, 999)
      },
      function (t) {
        t.note('rendersAfterStale', t.renders().length)
        t.select(t.find('list'), 'two')
      },
      function (t) {
        t.expect(t.render().depth === 1 && t.render().canGoBack === true, 'pushed')
        t.back()
      },
      function (t) {
        t.expect(t.render().depth === 0, 'back at the root')
        t.select(t.find('list'), 'one')
      },
      // The first phase is where the app starts from; leaving `active` saves the snapshot.
      function (t) {
        t.phase('active')
      },
      function (t) {
        t.phase('background')
      },
      function (t) {
        t.expect(t.snapshot() !== null, 'a snapshot was saved')
        t.restart()
      },
      function (t) {
        t.expect(t.render().screen.title === 'Detail one', 'the restored screen')
        t.expect(t.render().depth === 1, 'at the restored depth')
        t.back()
      },
      function (t) {
        t.note('countAfterRestore', t.find('metric').value)
        if (t.dev()) {
          t.advance(100)
        }
      },
      function (t) {
        if (!t.dev()) return
        var batches = t.devtools()
        var hello = batches.length > 0 ? batches[0][0] : undefined
        t.expect(hello && hello.type === 'hello', 'the first event is hello')
        t.note('hello', {
          protocolVersion: hello.protocolVersion,
          schemaVersion: hello.schemaVersion,
          platform: typeof hello.platform,
        })
        t.devtoolsCommand({
          type: 'emitPluginEvent',
          plugin: 'Contract',
          event: 'run',
          data: { case: 'resolve' },
        })
      },
      function (t) {
        if (t.dev()) t.advance(100)
      },
    ],
  })

  function byLabel(label) {
    return function (node) {
      return node.label === label
    }
  }
})()
