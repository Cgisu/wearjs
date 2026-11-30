import type { DevtoolsEvent } from '@wearjs/core/devtools'
import type { HostAdapter } from '@wearjs/devtools/host'
import { createExtensionAdapter } from './adapter'
import type { EvalException, ExtensionApi } from './adapter'

interface ChromeDevtools {
  inspectedWindow: {
    eval(
      expression: string,
      callback: (result: unknown, exception?: EvalException | null) => void,
    ): void
  }
  network: { onNavigated: ExtensionApi['onNavigated'] }
  panels: { themeName?: string }
}

interface InspectorGlobal {
  mountDevtools(
    root: HTMLElement,
    adapter: HostAdapter,
  ): { unmount(): void; session: { reset(): void } }
}

declare const chrome: { devtools: ChromeDevtools }
// Defined by inspector.js (the inspector's self-contained script), loaded first.
declare const WearDevtools: InspectorGlobal

const element = (id: string): HTMLElement => {
  const found = document.getElementById(id)
  if (!found) {
    throw new Error(`panel.html has no #${id}`)
  }
  return found
}

const note = element('wear-note')
const empty = element('wear-empty')
const root = element('wear-root')

const devtools = chrome.devtools
const api: ExtensionApi = {
  eval: (expression, callback) => devtools.inspectedWindow.eval(expression, callback),
  onNavigated: devtools.network.onNavigated,
  themeName: devtools.panels.themeName,
}

let handle: ReturnType<InspectorGlobal['mountDevtools']> | undefined
let forward: ((event: DevtoolsEvent) => void) | undefined
const pending: DevtoolsEvent[] = []

const adapter = createExtensionAdapter({
  api,
  onReset() {
    pending.length = 0
    handle?.session.reset()
  },
  onProblem(message) {
    note.textContent = message ?? ''
    note.hidden = message === null
  },
})

const connection = adapter.connect(event => {
  if (forward) {
    forward(event)
    return
  }
  pending.push(event)
  mount()
})

// The inspector is mounted when the first event arrives, so a tab without a
// wear.js app keeps the explanation. It reads through the connection above:
// events held until now are replayed, then the stream continues.
function mount(): void {
  empty.hidden = true
  root.hidden = false
  handle = WearDevtools.mountDevtools(root, {
    ...adapter,
    connect(onEvent) {
      forward = onEvent
      for (const event of pending.splice(0)) {
        onEvent(event)
      }
      return { send: command => connection.send(command), disconnect: () => undefined }
    },
  })
}
