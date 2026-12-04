;(function () {
  var params = new URLSearchParams(window.location.search)
  var scheme = params.get('scheme')
  var root = document.getElementById('root')
  var note = document.getElementById('note')
  if (params.get('width') === '380') {
    root.className = 'narrow'
  }

  var recorded = window.__WEAR_DEMO_EVENTS__ || []

  // The page's stand-in for the app. It starts from the last state, stack and
  // screen ids of the recording and answers commands with the events the
  // runtime would send for them. It does not run guards, handlers or renders.
  var appState = null
  var stores = {}
  var stack = []
  var screens = {}
  recorded.forEach(function (event) {
    if (event.type === 'state' && event.scope === 'app') {
      appState = event.state
    } else if (event.type === 'state' && event.scope === 'store') {
      stores[event.store] = event.state
    } else if (event.type === 'navigation') {
      stack = event.stack
      event.stack.forEach(function (frame) {
        screens[frame.screenId] = true
      })
    }
  })

  function merge(state, partial) {
    var next = {}
    Object.keys(state || {}).forEach(function (key) {
      next[key] = state[key]
    })
    var changed = []
    Object.keys(partial).forEach(function (key) {
      if (JSON.stringify(state && state[key]) !== JSON.stringify(partial[key])) {
        changed.push(key)
      }
      next[key] = partial[key]
    })
    return { state: next, changedKeys: changed }
  }

  function navigation(reason) {
    return { type: 'navigation', stack: stack, reason: reason, at: Date.now() }
  }

  function respond(command) {
    var at = Date.now()
    var merged
    switch (command.type) {
      case 'dispatchAction':
        // Every dispatched action is reported as handled.
        return [
          {
            type: 'action',
            handlerId: command.handlerId,
            value: command.value,
            renderId: command.renderId,
            outcome: 'handled',
            at: at,
          },
        ]
      case 'setState':
        merged = merge(appState, command.partial)
        appState = merged.state
        return [
          { type: 'state', scope: 'app', state: appState, changedKeys: merged.changedKeys, at: at },
        ]
      case 'patchStore':
        if (!Object.prototype.hasOwnProperty.call(stores, command.store)) {
          return []
        }
        merged = merge(stores[command.store], command.partial)
        stores[command.store] = merged.state
        return [
          {
            type: 'state',
            scope: 'store',
            store: command.store,
            state: merged.state,
            changedKeys: merged.changedKeys,
            at: at,
          },
        ]
      case 'back':
        if (stack.length < 2) {
          return []
        }
        stack = stack.slice(0, -1)
        return [navigation('back')]
      case 'navigate':
        if (!screens[command.screenId]) {
          return []
        }
        stack = stack.concat([{ screenId: command.screenId, params: command.params || {} }])
        return [navigation('push')]
      case 'emitPluginEvent':
        return [
          {
            type: 'bridge',
            phase: 'event',
            plugin: command.plugin,
            event: command.event,
            data: command.data,
            at: at,
          },
        ]
      default:
        return []
    }
  }

  var adapter = WearDevtools.createPlaybackAdapter(recorded, {
    colorScheme: scheme === 'dark' || scheme === 'light' ? scheme : undefined,
    respond: respond,
  })
  var recordOpen = adapter.openInEditor
  adapter.openInEditor = function (file, line, column) {
    recordOpen(file, line, column)
    note.textContent = 'Open in editor: ' + file + ':' + line + (column ? ':' + column : '')
  }

  WearDevtools.mountDevtools(root, adapter)
})()
