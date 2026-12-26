<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  diffState,
  editCommand,
  emptyState,
  formatTime,
  formatValue,
  restoreCommand,
} from '../model'
import type { StateChange, StateScope } from '../model'
import { useDevtools } from './context'
import CopyButton from './CopyButton.vue'
import EmptyState from './EmptyState.vue'
import SplitPane from './SplitPane.vue'
import ValueTree from './ValueTree.vue'

// A session file is read-only: no value can be edited or restored.
const { snapshot, send, file } = useDevtools()

interface ScopeTab {
  id: string
  title: string
  scope: StateScope
}

const scopes = computed<ScopeTab[]>(() => {
  const { app, stores } = snapshot.value.state
  return [
    ...(app ? [{ id: 'app', title: 'App state', scope: app }] : []),
    ...stores.map(scope => ({ id: `store:${scope.name}`, title: scope.name ?? 'store', scope })),
  ]
})

const wanted = ref('app')
const current = computed(() => scopes.value.find(tab => tab.id === wanted.value) ?? scopes.value[0])
const viewed = ref<StateChange | null>(null)
const sent = ref('')
const problem = ref('')

// Entries stay the same objects across snapshots, so identity finds the
// selection again until the bounded timeline drops it.
const timeline = computed(() => (current.value ? [...current.value.scope.timeline].reverse() : []))
const shownChange = computed(() =>
  viewed.value && current.value?.scope.timeline.includes(viewed.value) ? viewed.value : null,
)
const previous = computed(() => {
  const list = current.value?.scope.timeline ?? []
  const index = shownChange.value ? list.indexOf(shownChange.value) : -1
  return index > 0 ? list[index - 1] : undefined
})
const diff = computed(() =>
  shownChange.value ? diffState(previous.value?.state, shownChange.value.state) : undefined,
)
const restore = computed(() =>
  shownChange.value && current.value
    ? restoreCommand(current.value.scope.name, shownChange.value.state, current.value.scope.state)
    : undefined,
)

function choose(id: string): void {
  wanted.value = id
  viewed.value = null
  sent.value = ''
  problem.value = ''
}

// The app answers with a state event; until it does, the note says what was sent.
watch(
  () => current.value?.scope,
  () => {
    sent.value = ''
  },
)

function edit(segments: readonly string[], value: unknown): void {
  const tab = current.value
  if (!tab) {
    return
  }
  const result = editCommand(tab.scope.name, tab.scope.state, segments, { ok: true, value })
  if (!result.ok) {
    problem.value = result.message
    return
  }
  problem.value = ''
  send(result.value)
  sent.value = `Sent ${result.value.type} ${formatValue(result.value.partial, 80)}`
}

function doRestore(): void {
  if (!restore.value) {
    return
  }
  send(restore.value.command)
  sent.value = `Sent ${restore.value.command.type} ${formatValue(restore.value.command.partial, 80)}`
}

const keysOf = (change: StateChange): string => {
  const keys = change.changedKeys
  return keys.length <= 3 ? keys.join(', ') : `${keys.slice(0, 3).join(', ')} +${keys.length - 3}`
}

const STATUS_TEXT = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const
const STATUS_MARK = { added: '+', removed: '−', changed: '~' } as const
</script>

<template>
  <div class="state">
    <div class="scopes" role="group" aria-label="State scope">
      <button
        v-for="tab in scopes"
        :key="tab.id"
        type="button"
        class="wd-chip"
        :aria-pressed="tab.id === current?.id"
        @click="choose(tab.id)"
      >
        {{ tab.title }}
      </button>
      <span v-if="snapshot.state.stores.length === 0" class="wd-muted hint">
        Named stores appear here: give one a name with <code>createStore({ name })</code>.
      </span>
    </div>

    <EmptyState v-if="!current" :state="emptyState('state', snapshot)" />

    <SplitPane v-else name="state" class="body" label="Resize the value">
      <template #first>
        <section class="pane value-pane" :aria-label="`${current.title} value`">
          <h3 class="wd-heading head">
            <span v-if="shownChange">Snapshot at {{ formatTime(shownChange.at) }} (read-only)</span>
            <span v-else>{{
              current.id === 'app' ? 'Current app state' : `Current state of ${current.title}`
            }}</span>
            <span class="head-actions">
              <button v-if="shownChange" type="button" class="wd-btn live" @click="viewed = null">
                Back to current
              </button>
              <CopyButton
                label="Copy the state as JSON"
                :text="
                  () => JSON.stringify(shownChange?.state ?? current?.scope.state, null, 2) ?? ''
                "
              />
            </span>
          </h3>
          <p v-if="sent && !shownChange" class="wd-note" role="status">
            {{ sent }}. The value updates when the app reports the change.
          </p>
          <p v-if="problem" class="wd-form-problem note-problem" role="alert">{{ problem }}</p>

          <ValueTree
            v-if="shownChange"
            :key="`snap-${current.id}-${shownChange.at}`"
            :value="shownChange.state"
            :changed="shownChange.changedKeys"
            :label="`${current.title} snapshot`"
          />
          <ValueTree
            v-else
            :key="current.id"
            :value="current.scope.state"
            :changed="current.scope.changedKeys"
            :label="`${current.title} value`"
            :editable="!file"
            @edit="edit"
          />
          <p v-if="!shownChange" class="wd-note">
            Dots mark keys changed by the latest change.{{
              file ? '' : ' Select a value and press Enter to edit it.'
            }}
          </p>

          <template v-if="shownChange && diff">
            <h4 class="wd-heading">
              {{ previous ? `Changes since ${formatTime(previous.at)}` : 'First recorded state' }}
            </h4>
            <p v-if="diff.entries.length === 0" class="wd-note">
              No difference from the previous state.
            </p>
            <ul v-else class="diff">
              <li v-for="entry in diff.entries" :key="entry.key" :class="`diff-${entry.status}`">
                <span class="mark" :title="STATUS_TEXT[entry.status]">{{
                  STATUS_MARK[entry.status]
                }}</span>
                <span class="wd-sr">{{ STATUS_TEXT[entry.status] }}</span>
                <span class="wd-mono key">{{ entry.key }}</span>
                <span v-if="entry.status !== 'added'" class="wd-mono before">{{
                  formatValue(entry.before, 60)
                }}</span>
                <span v-if="entry.status === 'changed'" class="wd-muted" aria-hidden="true">→</span>
                <span v-if="entry.status !== 'removed'" class="wd-mono after">{{
                  formatValue(entry.after, 60)
                }}</span>
              </li>
            </ul>
            <div v-if="restore && !file" class="restore">
              <button type="button" class="wd-btn wd-btn-primary" @click="doRestore">
                Restore this snapshot
              </button>
              <span v-if="restore.keptKeys.length > 0" class="wd-muted">
                Keys not in the snapshot keep their value: {{ restore.keptKeys.join(', ') }}.
              </span>
            </div>
            <p v-if="sent" class="wd-note" role="status">
              {{ sent }}. The value updates when the app reports the change.
            </p>
          </template>
        </section>
      </template>
      <template #second>
        <section class="pane timeline-pane" aria-label="Timeline">
          <h3 class="wd-heading">Timeline</h3>
          <p v-if="timeline.length === 0" class="wd-empty">No changes recorded for this scope.</p>
          <ul v-else class="timeline">
            <li v-for="(change, index) in timeline" :key="change.at + ':' + index">
              <button
                type="button"
                class="change"
                :aria-pressed="change === shownChange"
                @click="viewed = change === shownChange ? null : change"
              >
                <span class="wd-mono wd-muted time">{{ formatTime(change.at) }}</span>
                <span class="wd-mono keys">{{ keysOf(change) || '(no keys)' }}</span>
                <span v-if="index === 0" class="wd-pill">latest</span>
              </button>
            </li>
          </ul>
        </section>
      </template>
    </SplitPane>
  </div>
</template>

<style scoped>
.state {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.scopes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--wd-border);
}

.body {
  flex: 1 1 0;
  min-height: 0;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.head-actions {
  display: inline-flex;
  gap: 6px;
}

.live {
  white-space: nowrap;
}

.note-problem {
  padding: 4px 12px;
}

.diff {
  margin: 0;
  padding: 2px 0;
  list-style: none;
}

.diff li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  padding: 2px 10px;
}

.diff .mark {
  width: 12px;
  font-weight: 700;
  text-align: center;
}

.diff-added .mark,
.diff-added .after {
  color: var(--wd-ok);
}

.diff-removed .mark,
.diff-removed .before {
  color: var(--wd-error);
  text-decoration: line-through;
}

.diff-changed .mark {
  color: var(--wd-warn);
}

.diff .before,
.diff .after {
  overflow-wrap: anywhere;
}

.restore {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 6px 10px;
}

.timeline {
  margin: 0;
  padding: 0;
  list-style: none;
}

.change {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  padding: 6px 12px;
  border: 0;
  border-bottom: 1px solid var(--wd-border);
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.change:hover {
  background: var(--wd-bg-hover);
}

.change[aria-pressed='true'] {
  background: var(--wd-accent-bg);
}

.time {
  flex: none;
}

.keys {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.change .wd-pill {
  margin-left: auto;
}
</style>
