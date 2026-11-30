<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDevtools } from './context'
import type { PanelDefinition } from './panels'

const props = defineProps<{ panels: readonly PanelDefinition[] }>()

const { adapter, snapshot, send, thresholds } = useDevtools()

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

// Follow the page's colour scheme unless the host fixes one.
const media =
  typeof globalThis.matchMedia === 'function'
    ? globalThis.matchMedia('(prefers-color-scheme: dark)')
    : undefined
const systemDark = ref(media?.matches ?? false)
const onSchemeChange = (event: MediaQueryListEvent): void => {
  systemDark.value = event.matches
}
const scheme = computed(() => adapter.colorScheme ?? (systemDark.value ? 'dark' : 'light'))

const status = computed(() => snapshot.value.connection)
const hello = computed(() => status.value.hello)

// A tool opened after the app started may have missed `hello` (the hook only
// buffers recent events), so ask for a snapshot when none arrives.
let snapshotTimer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  media?.addEventListener('change', onSchemeChange)
  snapshotTimer = setTimeout(() => {
    if (snapshot.value.connection.status !== 'connected') {
      send({ type: 'requestSnapshot' })
    }
  }, 600)
})
onBeforeUnmount(() => {
  media?.removeEventListener('change', onSchemeChange)
  clearTimeout(snapshotTimer)
})

function badgeOf(panel: PanelDefinition): string | undefined {
  const value = panel.badge?.(snapshot.value, thresholds)
  return value === undefined || value === 0 || value === '' ? undefined : String(value)
}
</script>

<template>
  <div class="wd-root" :data-scheme="scheme">
    <header class="wd-bar">
      <span
        class="wd-status"
        :class="status.status === 'connected' ? 'wd-status-on' : 'wd-status-off'"
        role="status"
      >
        <span class="wd-dot" aria-hidden="true"></span>
        {{ status.status === 'connected' ? 'Connected' : 'Waiting for app' }}
      </span>
      <span v-if="hello" class="wd-bar-app">
        <span class="wd-mono">{{ hello.appId ?? 'app' }}</span>
        <span class="wd-muted">{{ hello.platform }}</span>
      </span>
      <span class="wd-spacer"></span>
      <span class="wd-counts" aria-label="Session counts">
        <span title="Renders">{{ snapshot.performance.renderCount }} renders</span>
        <span v-if="snapshot.console.errors > 0" class="wd-count-error">
          {{ snapshot.console.errors }} errors
        </span>
        <span v-if="snapshot.console.warnings > 0" class="wd-count-warn">
          {{ snapshot.console.warnings }} warnings
        </span>
      </span>
      <button
        type="button"
        class="wd-btn"
        title="Ask the app for its current state"
        @click="send({ type: 'requestSnapshot' })"
      >
        Refresh
      </button>
    </header>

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
  color-scheme: dark;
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
  font: 12px/1.45 var(--wd-sans);
}

.wd-root button,
.wd-root input,
.wd-root select {
  font: inherit;
  color: inherit;
}

.wd-root :focus-visible {
  outline: 2px solid var(--wd-focus);
  outline-offset: -2px;
}

.wd-root .wd-mono {
  font-family: var(--wd-mono);
  font-size: 12px;
}

.wd-root .wd-muted {
  color: var(--wd-muted);
}

.wd-root .wd-btn {
  padding: 3px 9px;
  border: 1px solid var(--wd-border);
  border-radius: 4px;
  background: var(--wd-bg-alt);
  cursor: pointer;
}

.wd-root .wd-btn:hover {
  background: var(--wd-bg-hover);
}

.wd-root .wd-btn-primary {
  border-color: var(--wd-accent);
  background: var(--wd-accent-bg);
  color: var(--wd-accent);
  font-weight: 600;
}

.wd-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg-alt);
}

.wd-bar-app {
  display: inline-flex;
  gap: 6px;
}

.wd-spacer {
  flex: 1 1 0;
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
  background: var(--wd-ok);
}

.wd-counts {
  display: inline-flex;
  gap: 10px;
  color: var(--wd-muted);
}

.wd-count-error {
  color: var(--wd-error);
  font-weight: 600;
}

.wd-count-warn {
  color: var(--wd-warn);
  font-weight: 600;
}

.wd-tabs {
  display: flex;
  /* Six tabs do not fit a side panel; the strip scrolls instead of clipping. */
  overflow-x: auto;
  scrollbar-width: thin;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg);
}

.wd-tab {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  padding: 6px 14px;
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
  border-bottom-color: var(--wd-accent);
  color: var(--wd-fg);
  font-weight: 600;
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
  padding: 3px 7px;
  border: 1px solid var(--wd-border);
  border-radius: 4px;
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
  background: var(--wd-bg-alt);
}

/* A toggle button that belongs to a group of filters. */
.wd-root .wd-chip {
  padding: 2px 9px;
  border: 1px solid var(--wd-border);
  border-radius: 11px;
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
  padding: 5px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg-alt);
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.wd-root .wd-empty {
  margin: 0;
  padding: 14px 12px;
  color: var(--wd-muted);
}

.wd-root .wd-note {
  margin: 0;
  padding: 4px 10px;
  color: var(--wd-muted);
  font-size: 11px;
}

.wd-root .wd-form-problem {
  margin: 0;
  color: var(--wd-error);
  font-size: 11px;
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
