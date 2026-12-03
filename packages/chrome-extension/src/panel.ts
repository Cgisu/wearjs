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
  panels: { themeName?: string; setThemeChangeHandler?(handler: (name: string) => void): void }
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
  setThemeChangeHandler:
    typeof devtools.panels.setThemeChangeHandler === 'function'
      ? handler => devtools.panels.setThemeChangeHandler?.(handler)
      : undefined,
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
  // After a navigation to a page without an app, the explanation comes back;
  // the inspector stays mounted and shows again when an app appears.
  onPresence(present) {
    if (handle) {
      empty.hidden = present
      root.hidden = !present
    }
  },
})

// The page around the inspector (the explanation) follows the DevTools theme too.
// The inspector mounts later, so it starts from the scheme current at that time.
let scheme = adapter.colorScheme ?? 'light'
const applyScheme = (next: typeof scheme): void => {
  scheme = next
  document.documentElement.setAttribute('data-scheme', next === 'light' ? 'light' : 'dark')
}
applyScheme(scheme)
adapter.onColorSchemeChange?.(applyScheme)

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
    colorScheme: scheme,
    connect(onEvent) {
      forward = onEvent
      for (const event of pending.splice(0)) {
        onEvent(event)
      }
      return { send: command => connection.send(command), disconnect: () => undefined }
    },
  })
}
