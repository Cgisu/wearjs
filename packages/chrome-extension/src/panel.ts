import type { DevtoolsEvent } from '@wearjs/core/devtools'
import type { HostAdapter, SavedFile } from '@wearjs/devtools/host'
import type { SessionFile, SessionFileInfo, SessionFileResult } from '@wearjs/devtools/model'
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

interface InspectorHandle {
  unmount(): void
  session: { reset(): void }
  open(file: SessionFile): void
  readonly file: SessionFileInfo | null
  onFileChange(listener: (file: SessionFileInfo | null) => void): () => void
}

interface InspectorGlobal {
  mountDevtools(root: HTMLElement, adapter: HostAdapter): InspectorHandle
  createBrowserFiles(): Required<Pick<HostAdapter, 'saveFile' | 'openFile'>>
  parseSessionFile(text: string): SessionFileResult
}

declare const chrome: { devtools: ChromeDevtools }
// Defined by inspector.js (the inspector's self-contained script), loaded first.
declare const WearDevtools: InspectorGlobal

const element = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const found = document.getElementById(id)
  if (!found) {
    throw new Error(`panel.html has no #${id}`)
  }
  return found as T
}

const note = element('wear-note')
const empty = element('wear-empty')
const root = element('wear-root')
const openButton = element<HTMLButtonElement>('wear-open')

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

let handle: InspectorHandle | undefined
let forward: ((event: DevtoolsEvent) => void) | undefined
const pending: DevtoolsEvent[] = []
// Whether the inspected page has an app; undefined until the adapter knows.
let present: boolean | undefined

const showNote = (message: string | null): void => {
  note.textContent = message ?? ''
  note.hidden = message === null
}

// The inspector stays on show while a session file is open, app or not.
const showInspector = (): void => {
  const shown = handle !== undefined && (present !== false || handle.file !== null)
  empty.hidden = shown
  root.hidden = !shown
}

const adapter = createExtensionAdapter({
  api,
  onReset() {
    pending.length = 0
    handle?.session.reset()
  },
  onProblem: showNote,
  // After a navigation to a page without an app, the explanation comes back;
  // the inspector stays mounted and shows again when an app appears.
  onPresence(next) {
    present = next
    showInspector()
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

// Session files go through the browser's own file chooser and download.
const files = WearDevtools.createBrowserFiles()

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
function mount(): InspectorHandle {
  if (handle) {
    return handle
  }
  const mounted = WearDevtools.mountDevtools(root, {
    ...adapter,
    ...files,
    colorScheme: scheme,
    connect(onEvent) {
      forward = onEvent
      for (const event of pending.splice(0)) {
        onEvent(event)
      }
      return { send: command => connection.send(command), disconnect: () => undefined }
    },
  })
  handle = mounted
  mounted.onFileChange(showInspector)
  showInspector()
  return mounted
}

// A saved session can be opened before any app shows up.
openButton.addEventListener('click', () => {
  void files.openFile().then(
    (chosen: SavedFile | undefined) => {
      if (!chosen) {
        return
      }
      const result = WearDevtools.parseSessionFile(chosen.text)
      if (!result.ok) {
        showNote(result.message)
        return
      }
      showNote(null)
      mount().open(result.file)
    },
    () => showNote('The file could not be read.'),
  )
})
