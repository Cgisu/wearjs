<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  emptyState,
  filterRequests,
  formatBytes,
  formatTime,
  requestStatus,
  requestStatusText,
  shortUrl,
} from '../model'
import type { RequestEntry, RequestKind } from '../model'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'
import ValueTree from './ValueTree.vue'

const { snapshot, session } = useDevtools()

const requests = computed(() => snapshot.value.requests)
const kind = ref<RequestKind>('all')
const text = ref('')
const entries = computed(() =>
  filterRequests(requests.value.entries, { kind: kind.value, text: text.value }),
)
const selectedKey = ref<number | null>(null)
const selected = computed(() =>
  selectedKey.value === null
    ? undefined
    : requests.value.entries.find(entry => entry.key === selectedKey.value),
)

const KINDS: readonly { value: RequestKind; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'failed', label: 'Failed' },
  { value: 'refused', label: 'Refused' },
  { value: 'pending', label: 'Pending' },
]

const duration = (entry: RequestEntry): string =>
  entry.durationMs === undefined
    ? ''
    : entry.durationMs >= 1000
      ? `${(entry.durationMs / 1000).toFixed(1)} s`
      : `${Math.round(entry.durationMs)} ms`
const size = (bytes: number | undefined): string => (bytes === undefined ? '' : formatBytes(bytes))
</script>

<template>
  <div class="requests">
    <section class="col list-col" aria-label="Requests">
      <div class="toolbar">
        <div class="chips" role="group" aria-label="Which requests">
          <button
            v-for="option in KINDS"
            :key="option.value"
            type="button"
            class="wd-chip"
            :aria-pressed="kind === option.value"
            @click="kind = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <input
          v-model="text"
          class="wd-input search"
          type="search"
          placeholder="Filter requests"
          aria-label="Filter requests by text"
        />
        <button type="button" class="wd-btn" @click="session.clear('requests')">Clear</button>
      </div>

      <EmptyState v-if="requests.entries.length === 0" :state="emptyState('requests', snapshot)" />
      <p v-else-if="entries.length === 0" class="wd-empty">No requests match the filter.</p>
      <table v-else class="list">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Request</th>
            <th scope="col">Status</th>
            <th scope="col" class="num">Size</th>
            <th scope="col" class="num">Duration</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="entry in entries"
            :key="entry.key"
            :class="{ selected: entry.key === selectedKey, [`s-${requestStatus(entry)}`]: true }"
          >
            <td class="wd-mono wd-muted time">{{ formatTime(entry.at) }}</td>
            <td class="name">
              <button
                type="button"
                class="pick wd-mono"
                :title="entry.url"
                :aria-pressed="entry.key === selectedKey"
                @click="selectedKey = entry.key === selectedKey ? null : entry.key"
              >
                <span class="method">{{ entry.method }}</span> {{ shortUrl(entry.url) }}
              </button>
            </td>
            <td>
              <span
                class="wd-pill"
                :class="{
                  'wd-pill-ok': requestStatus(entry) === 'ok',
                  'wd-pill-bad':
                    requestStatus(entry) === 'failed' ||
                    requestStatus(entry) === 'refused' ||
                    requestStatus(entry) === 'http-error',
                }"
              >
                {{ requestStatusText(entry) }}
              </span>
              <span v-if="entry.code" class="wd-mono code">{{ entry.code }}</span>
            </td>
            <td class="num wd-mono">{{ size(entry.responseBytes) }}</td>
            <td class="num wd-mono">{{ duration(entry) }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="col detail-col" aria-label="Selected request">
      <p v-if="!selected" class="wd-empty">Select a request to see its details.</p>
      <div v-else class="detail">
        <h3 class="wd-heading wd-mono url">{{ selected.method }} {{ selected.url }}</h3>
        <dl class="facts">
          <dt>Status</dt>
          <dd class="wd-mono">{{ requestStatusText(selected) }}</dd>
          <template v-if="selected.durationMs !== undefined">
            <dt>Duration</dt>
            <dd class="wd-mono">{{ duration(selected) }}</dd>
          </template>
          <template v-if="selected.requestBytes !== undefined">
            <dt>Request body</dt>
            <dd class="wd-mono">{{ size(selected.requestBytes) }}</dd>
          </template>
          <template v-if="selected.responseBytes !== undefined">
            <dt>Response body</dt>
            <dd class="wd-mono">{{ size(selected.responseBytes) }}</dd>
          </template>
        </dl>
        <template v-if="selected.refused !== undefined">
          <h4 class="sub">Refused by the network policy</h4>
          <p class="wd-mono error-text">{{ selected.refused }}</p>
          <p class="wd-note">
            The policy is network.allow in wear.config.json: HTTPS only, and only the hosts it lists
            when it lists any. A shell does not request a refused URL and does not follow a redirect
            to one.
          </p>
        </template>
        <template v-else-if="selected.error !== undefined">
          <h4 class="sub">Error</h4>
          <p class="wd-mono error-text">
            <template v-if="selected.code">{{ selected.code }}: </template>{{ selected.error }}
          </p>
        </template>
        <h4 class="sub">Request headers</h4>
        <ValueTree
          v-if="selected.headers !== undefined"
          :key="selected.key + 'headers'"
          :value="selected.headers"
          :initial-depth="1"
          label="Request headers"
        />
        <p v-else class="wd-note">No headers.</p>
        <h4 class="sub">Request body</h4>
        <pre v-if="selected.body !== undefined" class="wd-mono body">{{ selected.body }}</pre>
        <p v-else class="wd-note">No body.</p>
        <p
          v-if="
            selected.body !== undefined &&
            selected.requestBytes !== undefined &&
            selected.body.length < selected.requestBytes
          "
          class="wd-note"
        >
          The first {{ selected.body.length }} characters of {{ size(selected.requestBytes) }}.
        </p>
        <p class="wd-note">The response body is not shown, only its size.</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.requests {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto;
  min-height: 0;
  overflow: auto;
}

@container (min-width: 720px) {
  .requests {
    grid-template-columns: minmax(0, 3fr) minmax(280px, 2fr);
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;
  }

  .col {
    overflow: auto;
  }

  .detail-col {
    border-top: 0;
    border-left: 1px solid var(--wd-border);
  }
}

.col {
  min-width: 0;
  min-height: 0;
}

.detail-col {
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

.list {
  width: 100%;
  border-collapse: collapse;
}

.list th {
  padding: 3px 10px;
  border-bottom: 1px solid var(--wd-border);
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
  text-align: left;
}

.list td {
  padding: 2px 10px;
  border-bottom: 1px solid var(--wd-border);
  vertical-align: baseline;
}

.list tr.selected td {
  background: var(--wd-accent-bg);
}

.list tr.s-failed td,
.list tr.s-refused td {
  background: var(--wd-error-bg);
}

.list tr.s-failed.selected td,
.list tr.s-refused.selected td {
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

.method {
  color: var(--wd-muted);
}

.code {
  margin-left: 6px;
  color: var(--wd-error);
  font-size: 11px;
}

.url {
  margin: 0;
  padding: 8px 10px 4px;
  overflow-wrap: anywhere;
}

.facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 2px 10px;
  margin: 0;
  padding: 4px 10px;
}

.facts dt {
  color: var(--wd-muted);
}

.facts dd {
  margin: 0;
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

.body {
  max-height: 200px;
  margin: 2px 10px 4px;
  padding: 4px 6px;
  overflow: auto;
  border: 1px solid var(--wd-border);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
