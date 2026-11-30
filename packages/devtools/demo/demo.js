;(function () {
  var params = new URLSearchParams(window.location.search)
  var scheme = params.get('scheme')
  var root = document.getElementById('root')
  var note = document.getElementById('note')
  if (params.get('width') === '380') {
    root.className = 'narrow'
  }

  var adapter = WearDevtools.createReplayAdapter(window.__WEAR_DEMO_EVENTS__ || [], {
    colorScheme: scheme === 'dark' || scheme === 'light' ? scheme : undefined,
    // Stand-in for the app: every dispatched action is reported as handled.
    respond: function (command) {
      if (command.type !== 'dispatchAction') {
        return []
      }
      return [
        {
          type: 'action',
          handlerId: command.handlerId,
          value: command.value,
          renderId: command.renderId,
          outcome: 'handled',
          at: Date.now(),
        },
      ]
    },
  })
  var recordOpen = adapter.openInEditor
  adapter.openInEditor = function (file, line, column) {
    recordOpen(file, line, column)
    note.textContent = 'Open in editor: ' + file + ':' + line + (column ? ':' + column : '')
  }

  WearDevtools.mountDevtools(root, adapter)
})()
