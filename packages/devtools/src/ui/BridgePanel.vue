<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import {
  bridgeEventNames,
  bridgePlugins,
  callStatus,
  emitEventCommand,
  filterCalls,
  formatTime,
  formatValue,
  isSlowPending,
  pendingAge,
} from '../model'
import type { BridgeCall, BridgeNativeEvent } from '../model'
import { useDevtools } from './context'
import ValueTree from './ValueTree.vue'

const { snapshot, session, send, thresholds } = useDevtools()
const ids = useId()

const bridge = computed(() => snapshot.value.bridge)
const plugins = computed(() => bridgePlugins(bridge.value.calls, bridge.value.events))
const picked = shallowRef<ReadonlySet<string>>(new Set())
const text = ref('')
const calls = computed(() =>
  filterCalls(bridge.value.calls, { plugins: picked.value, text: text.value }),
)
const events = computed(() => [...bridge.value.events].reverse())
const selectedId = ref<string | null>(null)
const selected = computed(() =>
  selectedId.value === null
    ? undefined
    : bridge.value.calls.find(call => call.id === selectedId.value),
)

const latestAt = computed(() => snapshot.value.latestAt)
const slow = (call: BridgeCall): boolean =>
  isSlowPending(call, latestAt.value, thresholds.slowPendingMs)

function togglePlugin(name: string): void {
  const next = new Set(picked.value)
  if (!next.delete(name)) {
    next.add(name)
  }
  picked.value = next
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const duration = (call: BridgeCall): string =>
  call.pending
    ? ''
    : call.durationMs === undefined
      ? '–'
      : call.durationMs >= 1000
        ? seconds(call.durationMs)
        : `${Math.round(call.durationMs * 10) / 10} ms`

// Emit form.
const plugin = ref('')
const eventName = ref('')
const dataText = ref('')
const problem = ref('')
const sent = ref('')
const eventNames = computed(() => bridgeEventNames(bridge.value.events, plugin.value.trim()))

function emitEvent(): void {
  const result = emitEventCommand(plugin.value, eventName.value, dataText.value)
  if (!result.ok) {
    problem.value = result.message
    return
  }
  problem.value = ''
  send(result.value)
  sent.value = `Sent ${result.value.plugin}.${result.value.event}. It appears in the native events when the app reports it.`
}

function reuse(event: BridgeNativeEvent): void {
  plugin.value = event.plugin
  eventName.value = event.event
  dataText.value = event.data === undefined ? '' : JSON.stringify(event.data)
  problem.value = ''
}
</script>

<template>
  <div class="bridge">
    <section class="col calls-col" aria-label="Plugin calls">
      <div class="toolbar">
        <div class="chips" role="group" aria-label="Plugin filter">
          <button
            v-for="name in plugins"
            :key="name"
            type="button"
            class="wd-chip"
            :aria-pressed="picked.has(name)"
            @click="togglePlugin(name)"
          >
            {{ name }}
          </button>
        </div>
        <input
          v-model="text"
          class="wd-input search"
          type="search"
          placeholder="Filter calls"
          aria-label="Filter calls by text"
        />
        <button type="button" class="wd-btn" @click="session.clear('bridge')">Clear</button>
      </div>

      <p v-if="bridge.calls.length === 0" class="wd-empty">
        No plugin calls yet. They appear when the app calls a plugin through the native bridge.
      </p>
      <p v-else-if="calls.length === 0" class="wd-empty">No calls match the filter.</p>
      <table v-else class="calls">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Call</th>
            <th scope="col">Status</th>
            <th scope="col" class="num">Duration</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="call in calls"
            :key="call.id + ':' + call.at"
            :class="{ selected: call.id === selectedId, [`s-${callStatus(call)}`]: true }"
          >
            <td class="wd-mono wd-muted time">{{ formatTime(call.at) }}</td>
            <td class="name">
              <button
                type="button"
                class="pick wd-mono"
                :aria-pressed="call.id === selectedId"
                @click="selectedId = call.id === selectedId ? null : call.id"
              >
                {{ call.plugin }}.{{ call.method }}
              </button>
            </td>
            <td>
              <span
                class="wd-pill"
                :class="{
                  'wd-pill-ok': callStatus(call) === 'ok',
                  'wd-pill-bad': callStatus(call) === 'error',
                  'wd-pill-warn': callStatus(call) === 'pending' && slow(call),
                }"
              >
                {{ callStatus(call) }}
              </span>
              <span
                v-if="slow(call)"
                class="slow"
                :title="`No response after ${seconds(pendingAge(call, latestAt))}; the threshold is ${seconds(thresholds.slowPendingMs)}`"
              >
                slow, {{ seconds(pendingAge(call, latestAt)) }}
              </span>
            </td>
            <td class="num wd-mono">{{ duration(call) }}</td>
          </tr>
        </tbody>
      </table>

      <div v-if="selected" class="detail" aria-label="Selected call">
        <h3 class="wd-heading">{{ selected.plugin }}.{{ selected.method }}</h3>
        <h4 class="sub">Arguments</h4>
        <ValueTree
          v-if="selected.args !== undefined"
          :key="selected.id + 'args'"
          :value="selected.args"
          :initial-depth="2"
          label="Arguments"
        />
        <p v-else class="wd-note">No arguments.</p>
        <template v-if="selected.error !== undefined">
          <h4 class="sub">Error</h4>
          <p class="wd-mono error-text">{{ selected.error }}</p>
        </template>
        <template v-else-if="!selected.pending">
          <h4 class="sub">Result</h4>
          <ValueTree
            v-if="selected.result !== undefined"
            :key="selected.id + 'result'"
            :value="selected.result"
            :initial-depth="2"
            label="Result"
          />
          <p v-else class="wd-note">No result.</p>
        </template>
        <p v-else class="wd-note">
          Waiting for a response<template v-if="slow(selected)"
            >; none for {{ seconds(pendingAge(selected, latestAt)) }}</template
          >.
        </p>
      </div>
    </section>

    <section class="col events-col" aria-label="Native events">
      <h3 class="wd-heading">Native events</h3>
      <p v-if="events.length === 0" class="wd-empty">
        No native events yet. Plugins report sensor samples and phone messages as events.
      </p>
      <ul v-else class="events">
        <li v-for="event in events" :key="event.id">
          <details>
            <summary>
              <span class="wd-mono wd-muted time">{{ formatTime(event.at) }}</span>
              <span class="wd-mono">{{ event.plugin }}</span>
              <span class="wd-mono ev">{{ event.event }}</span>
              <span class="wd-mono wd-muted data">{{ formatValue(event.data, 60) }}</span>
            </summary>
            <ValueTree
              v-if="event.data !== undefined"
              :value="event.data"
              :initial-depth="2"
              :label="`Data of ${event.plugin} ${event.event}`"
            />
            <p v-else class="wd-note">No data.</p>
            <button type="button" class="wd-btn reuse" @click="reuse(event)">
              Use in the form
            </button>
          </details>
        </li>
      </ul>

      <h3 class="wd-heading">Emit a plugin event</h3>
      <form class="form" novalidate @submit.prevent="emitEvent">
        <label class="field">
          <span>Plugin</span>
          <input
            v-model="plugin"
            class="wd-input wd-mono"
            type="text"
            :list="`${ids}-plugins`"
            autocomplete="off"
            spellcheck="false"
            placeholder="Health"
          />
        </label>
        <label class="field">
          <span>Event</span>
          <input
            v-model="eventName"
            class="wd-input wd-mono"
            type="text"
            :list="`${ids}-events`"
            autocomplete="off"
            spellcheck="false"
            placeholder="heartRate"
          />
        </label>
        <datalist :id="`${ids}-plugins`">
          <option v-for="name in plugins" :key="name" :value="name"></option>
        </datalist>
        <datalist :id="`${ids}-events`">
          <option v-for="name in eventNames" :key="name" :value="name"></option>
        </datalist>
        <label class="field data-field">
          <span>Data (JSON, optional)</span>
          <textarea
            v-model="dataText"
            class="wd-input wd-mono"
            rows="2"
            spellcheck="false"
            placeholder='{"bpm": 71}'
            :aria-invalid="problem !== ''"
          ></textarea>
        </label>
        <p v-if="problem" class="wd-form-problem data-field" role="alert">{{ problem }}</p>
        <div class="actions data-field">
          <button type="submit" class="wd-btn wd-btn-primary">Emit event</button>
          <span v-if="sent" class="wd-muted" role="status">{{ sent }}</span>
        </div>
      </form>
    </section>
  </div>
</template>

<style scoped>
.bridge {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto;
  min-height: 0;
  overflow: auto;
}

@container (min-width: 720px) {
  .bridge {
    grid-template-columns: minmax(0, 3fr) minmax(280px, 2fr);
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;
  }

  .col {
    overflow: auto;
  }

  .events-col {
    border-top: 0;
    border-left: 1px solid var(--wd-border);
  }
}

.col {
  min-width: 0;
  min-height: 0;
}

.events-col {
  border-top: 1px solid var(--wd-border);
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg-alt);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.search {
  flex: 1 1 120px;
  min-width: 0;
}

.calls {
  width: 100%;
  border-collapse: collapse;
}

.calls th {
  padding: 3px 10px;
  border-bottom: 1px solid var(--wd-border);
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
  text-align: left;
}

.calls td {
  padding: 2px 10px;
  border-bottom: 1px solid var(--wd-border);
  vertical-align: baseline;
}

.calls tr.selected td {
  background: var(--wd-accent-bg);
}

.calls tr.s-error td {
  background: var(--wd-error-bg);
}

.calls tr.s-error.selected td {
  background: var(--wd-accent-bg);
}

.num {
  text-align: right;
  white-space: nowrap;
}

.time {
  font-size: 11px;
  white-space: nowrap;
}

.name {
  overflow-wrap: anywhere;
}

.pick {
  padding: 0;
  border: 0;
  background: none;
  color: var(--wd-accent);
  cursor: pointer;
  text-align: left;
}

.pick[aria-pressed='true'] {
  font-weight: 700;
}

.slow {
  margin-left: 6px;
  color: var(--wd-warn);
  font-size: 11px;
  font-weight: 600;
}

.detail {
  border-top: 1px solid var(--wd-border);
}

.sub {
  margin: 0;
  padding: 6px 10px 0;
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
}

.error-text {
  margin: 0;
  padding: 2px 10px 8px;
  color: var(--wd-error);
  overflow-wrap: anywhere;
}

.events {
  margin: 0;
  padding: 0;
  list-style: none;
}

.events details {
  border-bottom: 1px solid var(--wd-border);
}

.events summary {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 3px 10px;
  cursor: pointer;
}

.ev {
  color: var(--wd-accent);
}

.data {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reuse {
  margin: 2px 10px 6px;
  font-size: 11px;
}

.form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 10px 12px;
}

.field {
  display: grid;
  gap: 2px;
  min-width: 0;
  color: var(--wd-muted);
}

.field .wd-input {
  width: 100%;
  min-width: 0;
  color: var(--wd-fg);
  resize: vertical;
}

.data-field {
  grid-column: 1 / -1;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
</style>
