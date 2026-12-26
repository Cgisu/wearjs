<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  ACTIVITY_FILTERS,
  activityCounts,
  activityItems,
  activityKindTitle,
  activityListText,
  describeFrame,
  emptyState,
  filterActivity,
  formatDuration,
  formatTime,
  openTarget,
  summaryFrame,
} from '../model'
import type { ActivityFilter, ActivityItem, StackFrame } from '../model'
import ActivityDetails from './ActivityDetails.vue'
import { useDevtools } from './context'
import CopyButton from './CopyButton.vue'
import EmptyState from './EmptyState.vue'
import { useOpenFrame } from './open-frame'
import SplitPane from './SplitPane.vue'

const { session, snapshot, thresholds } = useDevtools()
const { canOpen, open, notice, dismiss } = useOpenFrame()

/** Rows drawn at once; the button below the list draws as many more. */
const PAGE = 300

const filter = ref<ActivityFilter>('all')
const query = ref('')
const limit = ref(PAGE)
const items = computed(() => activityItems(snapshot.value, thresholds))
const counts = computed(() => activityCounts(items.value))
const filters = computed(() =>
  ACTIVITY_FILTERS.filter(
    item => !item.optional || counts.value[item.id] > 0 || filter.value === item.id,
  ),
)
const shown = computed(() => filterActivity(items.value, filter.value, query.value))
const rows = computed(() => shown.value.slice(0, limit.value))

function choose(id: ActivityFilter): void {
  filter.value = id
  limit.value = PAGE
}

const selectedKey = ref<string | null>(null)
const selected = computed(() => items.value.find(item => item.key === selectedKey.value))
// The row the keyboard reaches with Tab: the selected one, or the first.
const entryKey = computed(() =>
  rows.value.some(item => item.key === selectedKey.value)
    ? selectedKey.value
    : (rows.value[0]?.key ?? null),
)
const table = ref<HTMLTableElement>()

/** A click selects the row, unless it ended a selection of text. */
function pick(item: ActivityItem): void {
  const text = globalThis.getSelection?.()
  if (text && !text.isCollapsed && text.toString().trim() !== '') {
    return
  }
  selectedKey.value = item.key
}

function moveTo(index: number): void {
  const item = rows.value[Math.max(0, Math.min(index, rows.value.length - 1))]
  if (!item) {
    return
  }
  selectedKey.value = item.key
  void nextTick(() => {
    const row = table.value?.querySelector<HTMLElement>('tr[aria-selected="true"]')
    row?.focus()
    row?.scrollIntoView?.({ block: 'nearest' })
  })
}

function onKey(event: KeyboardEvent, index: number): void {
  // Keys inside a row's own control are the control's.
  if (event.target !== event.currentTarget) {
    return
  }
  switch (event.key) {
    case 'ArrowDown':
      moveTo(selectedKey.value === null ? index : index + 1)
      break
    case 'ArrowUp':
      moveTo(index - 1)
      break
    case 'Home':
      moveTo(0)
      break
    case 'End':
      moveTo(rows.value.length - 1)
      break
    case 'Enter':
    case ' ':
      selectedKey.value = rows.value[index].key
      break
    case 'Escape':
      if (selectedKey.value === null) {
        return
      }
      selectedKey.value = null
      break
    default:
      return
  }
  event.preventDefault()
}

function clear(): void {
  session.clear('actions')
  session.clear('bridge')
  session.clear('requests')
  session.clear('console')
  selectedKey.value = null
  limit.value = PAGE
}

const frameOf = (item: ActivityItem): StackFrame | undefined =>
  item.source.kind === 'log' ? summaryFrame(item.source.entry.stack) : undefined
const contextOf = (item: ActivityItem): string | undefined =>
  item.source.kind === 'log' ? item.source.entry.context : undefined
const addressOf = (item: ActivityItem): string | undefined =>
  item.source.kind === 'request' ? item.source.entry.url : undefined
</script>

<template>
  <SplitPane name="activity" label="Resize the details" :single="!selected">
    <template #first>
      <section class="activity" aria-label="Activity">
        <div class="wd-toolbar">
          <div class="filters" role="group" aria-label="What to show">
            <button
              v-for="item in filters"
              :key="item.id"
              type="button"
              class="wd-chip"
              :class="`tone-${item.id}`"
              :aria-pressed="filter === item.id"
              @click="choose(item.id)"
            >
              {{ item.title }} <span class="count">{{ counts[item.id] }}</span>
            </button>
          </div>
          <input
            v-model="query"
            class="wd-input search"
            type="search"
            placeholder="Search"
            aria-label="Search the activity"
            spellcheck="false"
          />
          <CopyButton
            title="Copy all"
            label="Copy all the lines shown"
            :text="() => activityListText(shown)"
            :disabled="shown.length === 0"
          />
          <button type="button" class="wd-btn" :disabled="items.length === 0" @click="clear">
            Clear
          </button>
        </div>

        <p v-if="notice" class="notice" role="status">
          <span>{{ notice }}</span>
          <button type="button" class="wd-btn" @click="dismiss">Dismiss</button>
        </p>

        <EmptyState v-if="items.length === 0" :state="emptyState('activity', snapshot)" />
        <p v-else-if="shown.length === 0" class="wd-empty">Nothing matches.</p>
        <table
          v-else
          ref="table"
          class="list"
          role="grid"
          aria-label="What the app did, newest first"
        >
          <thead class="wd-sr">
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Kind</th>
              <th scope="col">What</th>
              <th scope="col">Result</th>
              <th scope="col">Duration</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(item, index) in rows"
              :key="item.key"
              class="line"
              :class="`is-${item.tone}`"
              :data-kind="item.kind"
              :tabindex="item.key === entryKey ? 0 : -1"
              :aria-selected="item.key === selectedKey"
              @click="pick(item)"
              @keydown="onKey($event, index)"
            >
              <td class="time wd-mono wd-muted">{{ formatTime(item.at) }}</td>
              <td class="kind wd-muted">{{ activityKindTitle(item.kind) }}</td>
              <td class="what" :title="addressOf(item)">
                <span class="title wd-mono">{{ item.title }}</span>
                <span v-if="item.count > 1" class="times" :title="`${item.count} identical entries`"
                  >{{ item.count }}×</span
                >
                <span v-if="item.preview" class="preview wd-mono">{{ item.preview }}</span>
                <span v-if="contextOf(item)" class="context wd-muted">{{ contextOf(item) }}</span>
                <template v-if="frameOf(item)">
                  <button
                    v-if="canOpen(frameOf(item)!)"
                    type="button"
                    class="frame wd-mono"
                    :title="`Open ${openTarget(frameOf(item)!)?.file}:${openTarget(frameOf(item)!)?.line} in the editor`"
                    @click.stop="open(frameOf(item)!)"
                  >
                    {{ describeFrame(frameOf(item)!) }}
                  </button>
                  <span v-else class="context wd-mono">{{ describeFrame(frameOf(item)!) }}</span>
                </template>
              </td>
              <td class="result">
                <span class="status">{{ item.status }}</span>
                <span v-if="item.code" class="code wd-mono">{{ item.code }}</span>
                <span
                  v-if="item.answeredBy === 'tools'"
                  class="wd-pill"
                  title="The developer tools answered this call; it did not reach the watch or the development fallback."
                  >answered</span
                >
                <span
                  v-else-if="item.answeredBy === 'fallback'"
                  class="wd-pill"
                  title="The plugin's development fallback answered this call, in the browser preview."
                  >fallback</span
                >
              </td>
              <td class="took wd-mono wd-muted">
                {{ item.durationMs === undefined ? '' : formatDuration(item.durationMs) }}
              </td>
            </tr>
          </tbody>
        </table>
        <button
          v-if="shown.length > rows.length"
          type="button"
          class="wd-btn older"
          @click="limit += PAGE"
        >
          Show older ({{ shown.length - rows.length }})
        </button>
      </section>
    </template>
    <template #second>
      <ActivityDetails
        v-if="selected"
        :key="selected.key"
        :item="selected"
        @close="selectedKey = null"
      />
    </template>
  </SplitPane>
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.count {
  color: var(--wd-muted);
  font-weight: 400;
}

.search {
  flex: 1 1 130px;
  min-width: 0;
}

.notice {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 6px 12px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.notice > span {
  flex: 1 1 auto;
}

.list {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.line {
  cursor: default;
}

.line td {
  padding: 6px 6px;
  border-bottom: 1px solid var(--wd-border);
  vertical-align: baseline;
  cursor: text;
}

.line td:first-child {
  padding-left: 12px;
}

.line td:last-child {
  padding-right: 12px;
}

.line:hover td {
  background: var(--wd-bg-alt);
}

.line[aria-selected='true'] td {
  background: var(--wd-accent-bg);
}

.wd-root[data-contrast='more'] .line[aria-selected='true'] {
  outline: 2px solid var(--wd-fg);
  outline-offset: -2px;
}

.time,
.kind,
.took {
  width: 1%;
  white-space: nowrap;
}

.took {
  text-align: right;
}

.what {
  min-width: 0;
  overflow-wrap: anywhere;
}

.title {
  white-space: pre-wrap;
}

.preview {
  margin-left: 8px;
  color: var(--wd-muted);
}

.context {
  display: block;
  color: var(--wd-muted);
}

.frame {
  display: block;
  padding: 0;
  border: 0;
  background: none;
  color: var(--wd-accent);
  cursor: pointer;
  text-align: left;
  text-decoration: underline;
}

.times {
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 9px;
  background: var(--wd-bg-hover);
  font-size: 11px;
  font-weight: 600;
}

.result {
  width: 26%;
  overflow-wrap: anywhere;
}

.status {
  font-weight: 600;
}

.code {
  margin-left: 6px;
}

.result .wd-pill {
  margin-left: 6px;
}

.is-ok .status {
  color: var(--wd-ok);
}

.is-problem .status,
.is-problem .code,
.is-problem[data-kind='log'] .title {
  color: var(--wd-error);
}

.is-warn .status,
.is-warn[data-kind='log'] .title {
  color: var(--wd-warn);
}

.older {
  margin: 10px 12px;
}

/* Little room: the time and the duration are in the details. */
@container (max-width: 560px) {
  .time,
  .took {
    display: none;
  }

  .line td:nth-child(2) {
    padding-left: 12px;
  }
}
</style>
