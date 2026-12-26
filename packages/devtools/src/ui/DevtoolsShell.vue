<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef } from 'vue'
import {
  APP_DATA_INCLUDED_NOTE,
  APP_DATA_REMOVED_NOTE,
  commandsAllowed,
  defaultSessionName,
  resolveColorScheme,
  savedAtText,
  themeAttributes,
} from '../model'
import type { ColorScheme } from '../model'
import { useDevtools } from './context'
import type { PanelDefinition } from './panels'
import { pickedKey } from './picked'
import { simulateKey } from './simulate'
import type { SimulateRequest } from './simulate'

const props = defineProps<{ panels: readonly PanelDefinition[]; hostBar?: boolean }>()

const { adapter, snapshot, send, instruct, thresholds, files, file } = useDevtools()

const TAB_KEY = 'tab'
const stored = adapter.storage.get(TAB_KEY)
const active = ref(
  props.panels.some(panel => panel.id === stored) ? (stored as string) : props.panels[0]?.id,
)

const activePanel = computed(() => props.panels.find(panel => panel.id === active.value))

function activate(id: string): void {
  active.value = id
  adapter.storage.set(TAB_KEY, id)
}

// A panel can hand a call or an event to the forms of the Simulate panel.
const SIMULATE = 'simulate'
const simulateRequest = shallowRef<SimulateRequest | null>(null)
provide(simulateKey, {
  request: simulateRequest,
  ...(file || !props.panels.some(panel => panel.id === SIMULATE)
    ? {}
    : {
        show(request: SimulateRequest) {
          simulateRequest.value = request
          activate(SIMULATE)
        },
      }),
})

// A node picked in the preview is shown where its details are.
const SCREEN = 'tree'
const picked = shallowRef<string | null>(null)
provide(pickedKey, picked)
const stopPicks = adapter.onPreviewSelect?.(path => {
  if (props.panels.some(panel => panel.id === SCREEN)) {
    picked.value = path
    activate(SCREEN)
  }
})

const tabEls = ref<HTMLElement[]>([])

function onTabKey(event: KeyboardEvent, index: number): void {
  const last = props.panels.length - 1
  const next =
    event.key === 'ArrowRight'
      ? (index + 1) % props.panels.length
      : event.key === 'ArrowLeft'
        ? (index - 1 + props.panels.length) % props.panels.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : -1
  if (next === -1) {
    return
  }
  event.preventDefault()
  activate(props.panels[next].id)
  tabEls.value[next]?.focus()
}

// The host's scheme wins and may change while open (a theme switch in the
// browser's DevTools or the editor); without one, follow the system.
const query = (text: string): MediaQueryList | undefined =>
  typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia(text) : undefined
const darkMedia = query('(prefers-color-scheme: dark)')
const contrastMedia = query('(prefers-contrast: more)')
const system = reactive({
  dark: darkMedia?.matches ?? false,
  moreContrast: contrastMedia?.matches ?? false,
})
const onDarkChange = (event: MediaQueryListEvent): void => {
  system.dark = event.matches
}
const onContrastChange = (event: MediaQueryListEvent): void => {
  system.moreContrast = event.matches
}
const hostScheme = ref<ColorScheme | undefined>(adapter.colorScheme)
const stopHostScheme = adapter.onColorSchemeChange?.(next => {
  hostScheme.value = next
})
const theme = computed(() => themeAttributes(resolveColorScheme(hostScheme.value, system)))

const status = computed(() => snapshot.value.connection)
const hello = computed(() => status.value.hello)
// The app speaks another protocol than these tools: one line across the panels.
const mismatch = computed(() => {
  const compatibility = status.value.compatibility
  return compatibility.ok ? undefined : compatibility.message
})
const canSend = computed(() => !file && commandsAllowed(snapshot.value))
// A watch session takes the shell's display instruction; a page has its own Dim.
const isWatch = computed(() => {
  const platform = snapshot.value.connection.hello?.platform
  return platform === 'watchos' || platform === 'wearos'
})

// Session files: Save asks for a name and whether to include app data; Open
// and Save report one line (where the file went, or why it was refused).
const saving = ref(false)
const saveName = ref('')
const includeAppData = ref(false)
const message = ref('')
const messageIsProblem = ref(false)
const busy = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

function startSave(): void {
  if (saving.value) {
    saving.value = false
    return
  }
  saveName.value = defaultSessionName(snapshot.value)
  includeAppData.value = false
  saving.value = true
  void Promise.resolve().then(() => nameInput.value?.select())
}

async function save(): Promise<void> {
  if (!files.save || busy.value) {
    return
  }
  busy.value = true
  try {
    const line = await files.save({ name: saveName.value, includeAppData: includeAppData.value })
    saving.value = false
    message.value = line ?? ''
    messageIsProblem.value = false
  } catch {
    message.value = 'The session could not be saved.'
    messageIsProblem.value = true
  } finally {
    busy.value = false
  }
}

async function open(): Promise<void> {
  if (!files.open || busy.value) {
    return
  }
  busy.value = true
  try {
    const line = await files.open()
    message.value = line ?? ''
    messageIsProblem.value = line !== undefined
  } finally {
    busy.value = false
  }
}

// A tool opened after the app started may have missed `hello` (the hook only
// buffers recent events), so ask for a snapshot when none arrives.
let snapshotTimer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  darkMedia?.addEventListener('change', onDarkChange)
  contrastMedia?.addEventListener('change', onContrastChange)
  snapshotTimer = setTimeout(() => {
    if (snapshot.value.connection.status !== 'connected') {
      send({ type: 'requestSnapshot' })
    }
  }, 600)
})
onBeforeUnmount(() => {
  stopPicks?.()
  darkMedia?.removeEventListener('change', onDarkChange)
  contrastMedia?.removeEventListener('change', onContrastChange)
  stopHostScheme?.()
  clearTimeout(snapshotTimer)
})

function badgeOf(panel: PanelDefinition): string | undefined {
  const value = panel.badge?.(snapshot.value, thresholds)
  return value === undefined || value === 0 || value === '' ? undefined : String(value)
}
</script>

<template>
  <div class="wd-root" :data-scheme="theme.scheme" :data-contrast="theme.contrast">
    <header class="wd-bar">
      <div class="wd-tabs" role="tablist" aria-label="Inspector panels">
        <button
          v-for="(panel, index) in panels"
          :id="`wd-tab-${panel.id}`"
          :key="panel.id"
          :ref="el => (tabEls[index] = el as HTMLElement)"
          type="button"
          role="tab"
          class="wd-tab"
          :aria-selected="panel.id === active"
          :aria-controls="`wd-panel-${panel.id}`"
          :tabindex="panel.id === active ? 0 : -1"
          @click="activate(panel.id)"
          @keydown="onTabKey($event, index)"
        >
          {{ panel.title }}
          <span
            v-if="badgeOf(panel)"
            class="wd-badge"
            :class="{ 'wd-badge-warn': panel.badgeTone === 'warn' }"
          >
            {{ badgeOf(panel) }}
          </span>
        </button>
      </div>
      <div class="wd-tools">
        <span v-if="file" class="wd-status wd-status-file" role="status">
          <span class="wd-dot" aria-hidden="true"></span>
          Session file
        </span>
        <span
          v-else-if="!hostBar"
          class="wd-status"
          :class="status.status === 'connected' ? 'wd-status-on' : 'wd-status-off'"
          role="status"
        >
          <span class="wd-dot" aria-hidden="true"></span>
          {{ status.status === 'connected' ? 'Connected' : 'Waiting for app' }}
        </span>
        <span v-if="hello && (file || !hostBar)" class="wd-bar-app">
          <span>{{ hello.appId ?? 'app' }}</span>
          <span class="wd-muted">{{ hello.platform }}</span>
        </span>
        <span class="wd-counts" aria-label="Session counts">
          <span
            v-if="snapshot.display.phase && snapshot.display.phase !== 'active'"
            title="The app's phase and the screen"
          >
            {{ snapshot.display.phase }}{{ snapshot.display.dimmed ? ' · dimmed' : '' }}
          </span>
          <span
            v-if="snapshot.display.rendersWhileDimmed > 0"
            title="Renders sent while the screen was dimmed"
          >
            {{ snapshot.display.rendersWhileDimmed }}
            {{ snapshot.display.rendersWhileDimmed === 1 ? 'render' : 'renders' }} while dimmed
          </span>
        </span>
        <button
          v-if="!file"
          type="button"
          class="wd-btn wd-btn-quiet"
          title="Ask the app for its current state"
          :disabled="!canSend"
          @click="send({ type: 'requestSnapshot' })"
        >
          Refresh
        </button>
        <button
          v-if="!file && !hostBar && instruct && isWatch"
          type="button"
          class="wd-btn wd-btn-quiet"
          :aria-pressed="snapshot.display.dimmed ? 'true' : 'false'"
          title="Dim the watch's screen as the always-on display does (debug builds)"
          :disabled="!canSend"
          @click="
            instruct?.({ channel: 'display', state: snapshot.display.dimmed ? 'on' : 'dimmed' })
          "
        >
          Dim
        </button>
        <button
          v-if="files.save"
          type="button"
          class="wd-btn wd-btn-quiet"
          title="Save this session to a file"
          :aria-expanded="saving"
          aria-controls="wd-save-form"
          @click="startSave"
        >
          Save
        </button>
        <button
          v-if="files.open"
          type="button"
          class="wd-btn wd-btn-quiet"
          title="Open a saved session file"
          :disabled="busy"
          @click="open"
        >
          Open
        </button>
        <button
          v-if="files.close"
          type="button"
          class="wd-btn wd-btn-quiet"
          title="Close the file and show the app again"
          @click="files.close()"
        >
          Close file
        </button>
      </div>
    </header>

    <form
      v-if="saving && files.save"
      id="wd-save-form"
      class="wd-save"
      aria-label="Save session"
      @submit.prevent="save"
    >
      <label class="wd-save-name">
        <span>Name</span>
        <input ref="nameInput" v-model="saveName" class="wd-input" type="text" spellcheck="false" />
      </label>
      <label class="wd-save-check">
        <input v-model="includeAppData" type="checkbox" />
        Include app data
      </label>
      <p class="wd-note wd-save-note">
        {{ includeAppData ? APP_DATA_INCLUDED_NOTE : APP_DATA_REMOVED_NOTE }}
      </p>
      <div class="wd-save-actions">
        <button type="submit" class="wd-btn wd-btn-primary" :disabled="busy">Save</button>
        <button type="button" class="wd-btn" @click="saving = false">Cancel</button>
      </div>
    </form>

    <p
      v-if="message"
      class="wd-message"
      :class="{ 'wd-message-problem': messageIsProblem }"
      :role="messageIsProblem ? 'alert' : 'status'"
    >
      <span>{{ message }}</span>
      <button type="button" class="wd-btn" @click="message = ''">Dismiss</button>
    </p>

    <p v-if="file" class="wd-banner wd-banner-file" role="status">
      Session file "{{ file.name }}", saved {{ savedAtText(file.savedAt) }}. Read-only: no command
      is sent to an app.{{ file.appData === 'removed' ? ' App data was left out.' : '' }}
    </p>

    <p v-if="mismatch" class="wd-banner" role="alert">{{ mismatch }}</p>

    <main
      v-if="activePanel"
      :id="`wd-panel-${activePanel.id}`"
      class="wd-panel"
      role="tabpanel"
      :aria-labelledby="`wd-tab-${activePanel.id}`"
    >
      <KeepAlive>
        <component :is="activePanel.component" :key="activePanel.id" />
      </KeepAlive>
    </main>
  </div>
</template>

<style>
.wd-root .wd-banner {
  margin: 0;
  padding: 6px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.wd-root .wd-banner-file {
  background: var(--wd-accent-bg);
  color: var(--wd-fg);
}

.wd-root .wd-save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg-alt);
}

.wd-root .wd-save-name {
  display: inline-flex;
  flex: 1 1 14em;
  align-items: center;
  gap: 6px;
}

.wd-root .wd-save-name .wd-input {
  flex: 1 1 auto;
  min-width: 0;
}

.wd-root .wd-save-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.wd-root .wd-save-note {
  flex: 1 1 100%;
  padding: 0;
}

.wd-root .wd-save-actions {
  display: inline-flex;
  gap: 6px;
}

.wd-root .wd-message {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 4px 10px;
  border-bottom: 1px solid var(--wd-border);
}

.wd-root .wd-message > span {
  flex: 1 1 auto;
}

.wd-root .wd-message-problem {
  background: var(--wd-error-bg);
  color: var(--wd-error);
}
.wd-root {
  --wd-bg: #ffffff;
  --wd-bg-alt: #f4f5f7;
  --wd-bg-hover: #eaecf0;
  --wd-border: #d5d9e0;
  --wd-fg: #1b1f27;
  --wd-muted: #596273;
  --wd-accent: #1a56c8;
  --wd-accent-bg: #dfe9fc;
  --wd-error: #b3212a;
  --wd-error-bg: #fcebec;
  --wd-warn: #7a5200;
  --wd-warn-bg: #fbf0d4;
  --wd-ok: #17703f;
  --wd-ok-bg: #def3e6;
  --wd-focus: #1a56c8;
  --wd-focus-width: 2px;
  /* The wear.js green: connected, the selected node and primary actions only. */
  --wd-brand: #11783d;
  --wd-brand-bg: #ddf3e5;
  --wd-brand-fg: #ffffff;
  --wd-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace;
  --wd-sans: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  color-scheme: light;
}

.wd-root[data-scheme='dark'] {
  --wd-bg: #16191f;
  --wd-bg-alt: #1e232b;
  --wd-bg-hover: #29303a;
  --wd-border: #343c48;
  --wd-fg: #e4e8ee;
  --wd-muted: #9aa5b5;
  --wd-accent: #7eaaff;
  --wd-accent-bg: #1f3157;
  --wd-error: #ff8c92;
  --wd-error-bg: #3d1d21;
  --wd-warn: #f2c35b;
  --wd-warn-bg: #3a2e12;
  --wd-ok: #6fd69a;
  --wd-ok-bg: #173a27;
  --wd-focus: #9bbcff;
  --wd-brand: #4df08c;
  --wd-brand-bg: #183d27;
  --wd-brand-fg: #06210f;
  color-scheme: dark;
}

/* High contrast: system colours, borders instead of tinted backgrounds,
   thicker focus rings. Every state also has a non-colour cue (weight, a
   border or a glyph), so nothing relies on colour alone. */
.wd-root[data-contrast='more'] {
  --wd-bg: Canvas;
  --wd-bg-alt: Canvas;
  --wd-bg-hover: Canvas;
  --wd-border: CanvasText;
  --wd-fg: CanvasText;
  --wd-muted: CanvasText;
  --wd-accent: LinkText;
  --wd-accent-bg: Canvas;
  --wd-error-bg: Canvas;
  --wd-warn-bg: Canvas;
  --wd-ok-bg: Canvas;
  --wd-brand-bg: Canvas;
  --wd-focus: CanvasText;
  --wd-focus-width: 3px;
}

.wd-root[data-contrast='more'][data-scheme='light'] {
  --wd-error: #a1000f;
  --wd-warn: #6b4500;
  --wd-ok: #005a24;
  --wd-brand: #005a24;
  --wd-brand-fg: #ffffff;
}

.wd-root[data-contrast='more'][data-scheme='dark'] {
  --wd-error: #ffa3a8;
  --wd-warn: #ffd84d;
  --wd-ok: #7dffa9;
  --wd-brand: #4df08c;
  --wd-brand-fg: #000000;
}

.wd-root[data-contrast='more'] .wd-btn,
.wd-root[data-contrast='more'] .wd-chip,
.wd-root[data-contrast='more'] .wd-input,
.wd-root[data-contrast='more'] .wd-badge,
.wd-root[data-contrast='more'] .wd-pill {
  border: 1px solid CanvasText;
}

.wd-root[data-contrast='more'] .wd-btn:hover,
.wd-root[data-contrast='more'] .wd-chip:hover,
.wd-root[data-contrast='more'] .wd-tab:hover {
  outline: 1px dashed CanvasText;
  outline-offset: -1px;
}

@media (forced-colors: active) {
  .wd-root {
    --wd-focus: Highlight;
    --wd-focus-width: 3px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .wd-root *,
  .wd-root *::before,
  .wd-root *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}

.wd-root,
.wd-root *,
.wd-root *::before,
.wd-root *::after {
  box-sizing: border-box;
}

.wd-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--wd-bg);
  color: var(--wd-fg);
  /* The bar and the forms answer to the room the inspector has, not to the window. */
  container-type: inline-size;
  font: 13px/1.5 var(--wd-sans);
}

.wd-root button,
.wd-root input,
.wd-root select {
  font: inherit;
  color: inherit;
}

.wd-root :focus-visible {
  outline: var(--wd-focus-width) solid var(--wd-focus);
  outline-offset: calc(-1 * var(--wd-focus-width));
}

.wd-root .wd-mono {
  font-family: var(--wd-mono);
  font-size: 12px;
}

.wd-root .wd-muted {
  color: var(--wd-muted);
}

.wd-root .wd-btn {
  padding: 4px 11px;
  border: 1px solid var(--wd-border);
  border-radius: 7px;
  background: var(--wd-bg);
  cursor: pointer;
  white-space: nowrap;
}

/* An action that matters less than the content beside it. */
.wd-root .wd-btn-quiet {
  border-color: transparent;
  color: var(--wd-muted);
}

.wd-root .wd-btn:hover {
  background: var(--wd-bg-hover);
}

.wd-root .wd-btn-primary {
  border-color: var(--wd-brand);
  background: var(--wd-brand);
  color: var(--wd-brand-fg);
  font-weight: 600;
}

.wd-root .wd-btn-primary:hover {
  background: var(--wd-brand);
  filter: brightness(1.08);
}

.wd-root .wd-link {
  color: var(--wd-accent);
  text-decoration: underline;
}

.wd-bar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg);
}

.wd-tools {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 8px;
  margin-left: auto;
  padding: 4px 10px;
}

.wd-bar-app {
  display: inline-flex;
  gap: 6px;
}

.wd-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.wd-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--wd-muted);
}

.wd-status-on .wd-dot {
  background: var(--wd-brand);
}

.wd-status-file .wd-dot {
  border-radius: 1px;
  background: var(--wd-accent);
}

.wd-counts {
  display: inline-flex;
  gap: 10px;
  color: var(--wd-muted);
}

.wd-tabs {
  display: flex;
  flex: 0 1 auto;
  min-width: 0;
  padding: 0 4px;
  /* Where the tabs do not fit, the strip scrolls instead of clipping. */
  overflow-x: auto;
  scrollbar-width: none;
}

.wd-tab {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  padding: 9px 12px 8px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--wd-muted);
  cursor: pointer;
}

.wd-tab:hover {
  color: var(--wd-fg);
}

.wd-tab[aria-selected='true'] {
  border-bottom-color: var(--wd-brand);
  color: var(--wd-fg);
  font-weight: 600;
}

/* Little room: every tab stays in sight, on a second line if need be. */
@container (max-width: 620px) {
  .wd-tabs {
    flex-wrap: wrap;
  }

  .wd-tab {
    padding: 7px 9px 6px;
  }
}

.wd-badge {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--wd-error-bg);
  color: var(--wd-error);
  font-size: 11px;
  font-weight: 600;
  text-align: center;
}

.wd-badge-warn {
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.wd-root .wd-input {
  padding: 4px 9px;
  border: 1px solid var(--wd-border);
  border-radius: 7px;
  background: var(--wd-bg);
}

.wd-root .wd-input[aria-invalid='true'] {
  border-color: var(--wd-error);
}

.wd-root .wd-btn:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.wd-root .wd-btn:disabled:hover {
  background: var(--wd-bg);
}

.wd-root .wd-btn[aria-pressed='true'] {
  border-color: var(--wd-accent);
  background: var(--wd-accent-bg);
  color: var(--wd-accent);
  font-weight: 600;
}

/* A toggle button that belongs to a group of filters. */
.wd-root .wd-chip {
  padding: 4px 10px;
  border: 1px solid var(--wd-border);
  border-radius: 7px;
  background: var(--wd-bg);
  cursor: pointer;
}

.wd-root .wd-chip[aria-pressed='true'] {
  border-color: var(--wd-accent);
  background: var(--wd-accent-bg);
  color: var(--wd-accent);
  font-weight: 600;
}

.wd-root .wd-heading {
  margin: 0;
  padding: 9px 12px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg);
  font-size: 13px;
  font-weight: 650;
}

/* A small heading over one part of the details. */
.wd-root .wd-sub {
  margin: 0;
  padding: 6px 12px 0;
  color: var(--wd-muted);
  font-size: 13px;
  font-weight: 400;
}

/* The controls over a list; they stay while the list scrolls. */
.wd-root .wd-toolbar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg);
}

.wd-root .wd-empty {
  margin: 0;
  padding: 18px 16px;
  color: var(--wd-muted);
}

.wd-root .wd-note {
  margin: 0;
  padding: 4px 12px;
  color: var(--wd-muted);
}

.wd-root .wd-form-problem {
  margin: 0;
  color: var(--wd-error);
}

.wd-root .wd-pill {
  display: inline-block;
  padding: 0 7px;
  border: 1px solid var(--wd-border);
  border-radius: 9px;
  background: var(--wd-bg-alt);
  font-size: 11px;
  line-height: 16px;
}

.wd-root .wd-pill-ok {
  border-color: transparent;
  background: var(--wd-ok-bg);
  color: var(--wd-ok);
}

.wd-root .wd-pill-bad {
  border-color: transparent;
  background: var(--wd-error-bg);
  color: var(--wd-error);
}

.wd-root .wd-pill-warn {
  border-color: transparent;
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.wd-root .wd-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.wd-panel {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* Panels lay themselves out by the width they are given, not the window's. */
  container-type: inline-size;
}

.wd-panel > * {
  flex: 1 1 0;
  min-height: 0;
}
</style>
