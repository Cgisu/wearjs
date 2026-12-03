<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import {
  describeFrame,
  emptyState,
  formatTime,
  groupFrames,
  isUnmappedFrame,
  openTarget,
  summaryFrame,
  unmappedMessage,
} from '../model'
import type { ConsoleEntry, StackFrame } from '../model'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'

type Filter = 'all' | 'error' | 'warn' | 'log'

const FILTERS: readonly { id: Filter; title: string }[] = [
  { id: 'all', title: 'All' },
  { id: 'error', title: 'Errors' },
  { id: 'warn', title: 'Warnings' },
  { id: 'log', title: 'Logs' },
]

const { adapter, session, snapshot } = useDevtools()

const filter = ref<Filter>('all')
const query = ref('')
const expanded = shallowRef<ReadonlySet<number>>(new Set())
const libraryShown = shallowRef<ReadonlySet<number>>(new Set())
// A message the host gave when opening failed (no editor is set up); shown
// once per message, and not again after it has been dismissed.
const notice = ref('')
const dismissed = new Set<string>()
const list = ref<HTMLElement>()
// True while the view follows the newest entry; scrolling up releases it.
const stuck = ref(true)

const matchesLevel = (entry: ConsoleEntry): boolean =>
  filter.value === 'all' ||
  (filter.value === 'error' && entry.level === 'error') ||
  (filter.value === 'warn' && entry.level === 'warn') ||
  (filter.value === 'log' && (entry.level === 'info' || entry.level === 'debug'))

const matchesText = (entry: ConsoleEntry, needle: string): boolean =>
  needle === '' ||
  entry.text.toLowerCase().includes(needle) ||
  (entry.context?.toLowerCase().includes(needle) ?? false) ||
  entry.stack.some(frame => frame.text.toLowerCase().includes(needle))

const entries = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return snapshot.value.console.entries.filter(
    entry => matchesLevel(entry) && matchesText(entry, needle),
  )
})

function onScroll(): void {
  const el = list.value
  if (el) {
    stuck.value = el.scrollTop + el.clientHeight >= el.scrollHeight - 8
  }
}

watch(
  [() => snapshot.value.console, filter, query],
  () => {
    if (stuck.value) {
      void nextTick(() => {
        const el = list.value
        if (el) {
          el.scrollTop = el.scrollHeight
        }
      })
    }
  },
  { flush: 'post' },
)

function toggleStack(id: number): void {
  const next = new Set(expanded.value)
  if (!next.delete(id)) {
    next.add(id)
  }
  expanded.value = next
}

function toggleLibrary(id: number): void {
  const next = new Set(libraryShown.value)
  if (!next.delete(id)) {
    next.add(id)
  }
  libraryShown.value = next
}

function dismissNotice(): void {
  dismissed.add(notice.value)
  notice.value = ''
}

function clear(): void {
  session.clear('console')
  expanded.value = new Set()
  libraryShown.value = new Set()
  stuck.value = true
}

function show(message: string | undefined): void {
  if (message && !dismissed.has(message)) {
    notice.value = message
  }
}

function open(frame: StackFrame): void {
  const target = openTarget(frame)
  if (target === undefined) {
    return
  }
  try {
    const result = adapter.openInEditor?.(target.file, target.line, target.column)
    if (result) {
      result.then(
        answer => show(answer?.message),
        () => undefined,
      )
    }
  } catch {
    // An adapter that throws must not break the panel.
  }
}

const canOpen = (frame: StackFrame): boolean =>
  adapter.openInEditor !== undefined && openTarget(frame) !== undefined

const summary = (entry: ConsoleEntry): StackFrame | undefined => summaryFrame(entry.stack)
</script>

<template>
  <div class="console">
    <div class="toolbar">
      <div class="filters" role="group" aria-label="Level filter">
        <button
          v-for="item in FILTERS"
          :key="item.id"
          type="button"
          class="filter"
          :aria-pressed="filter === item.id"
          @click="filter = item.id"
        >
          {{ item.title }}
        </button>
      </div>
      <input
        v-model="query"
        class="search"
        type="search"
        placeholder="Filter text"
        aria-label="Filter console text"
      />
      <button type="button" class="wd-btn" @click="clear">Clear</button>
    </div>

    <p v-if="notice" class="notice" role="status">
      <span>{{ notice }}</span>
      <button type="button" class="stack-toggle" @click="dismissNotice">Dismiss</button>
    </p>

    <div ref="list" class="entries" role="log" aria-live="off" tabindex="0" @scroll="onScroll">
      <EmptyState
        v-if="snapshot.console.entries.length === 0"
        :state="emptyState('console', snapshot)"
      />
      <p v-else-if="entries.length === 0" class="empty">No entries match the filter.</p>
      <article
        v-for="entry in entries"
        :key="entry.id"
        class="entry"
        :class="`level-${entry.level}`"
      >
        <span class="time wd-mono wd-muted">{{ formatTime(entry.at) }}</span>
        <span class="level">{{ entry.level }}</span>
        <div class="body">
          <p class="text wd-mono">{{ entry.text }}</p>
          <p v-if="entry.context" class="context wd-muted">{{ entry.context }}</p>
          <p v-if="summary(entry)" class="summary wd-mono">
            <button
              v-if="canOpen(summary(entry)!)"
              type="button"
              class="frame"
              :title="`Open ${summary(entry)!.resolved?.file}:${summary(entry)!.resolved?.line} in the editor`"
              @click="open(summary(entry)!)"
            >
              {{ describeFrame(summary(entry)!) }}
            </button>
            <span v-else>{{ describeFrame(summary(entry)!) }}</span>
          </p>
          <button
            v-if="entry.stack.length > 0"
            type="button"
            class="stack-toggle"
            :aria-expanded="expanded.has(entry.id)"
            @click="toggleStack(entry.id)"
          >
            {{ expanded.has(entry.id) ? 'Hide' : 'Show' }} stack ({{ entry.stack.length }})
          </button>
          <template v-if="expanded.has(entry.id)">
            <ol class="stack">
              <li
                v-for="(frame, index) in groupFrames(entry.stack).shown"
                :key="index"
                class="wd-mono"
              >
                <button
                  v-if="canOpen(frame)"
                  type="button"
                  class="frame"
                  :title="`Open ${openTarget(frame)?.file}:${openTarget(frame)?.line} in the editor`"
                  @click="open(frame)"
                >
                  {{ describeFrame(frame) }}
                </button>
                <span v-else :title="isUnmappedFrame(frame) ? unmappedMessage(frame) : undefined">{{
                  describeFrame(frame)
                }}</span>
              </li>
            </ol>
            <template v-if="groupFrames(entry.stack).library.length > 0">
              <button
                type="button"
                class="stack-toggle"
                :aria-expanded="libraryShown.has(entry.id)"
                @click="toggleLibrary(entry.id)"
              >
                {{ libraryShown.has(entry.id) ? 'Hide' : 'Show' }} library frames ({{
                  groupFrames(entry.stack).library.length
                }})
              </button>
              <ol v-if="libraryShown.has(entry.id)" class="stack">
                <li
                  v-for="(frame, index) in groupFrames(entry.stack).library"
                  :key="index"
                  class="wd-mono"
                >
                  {{ describeFrame(frame) }}
                </li>
              </ol>
            </template>
          </template>
        </div>
        <span v-if="entry.count > 1" class="count" :title="`${entry.count} identical entries`">
          {{ entry.count }}
        </span>
      </article>
    </div>
  </div>
</template>

<style scoped>
.console {
  display: flex;
  flex-direction: column;
  min-height: 0;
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

.filters {
  display: inline-flex;
}

.filter {
  padding: 3px 9px;
  border: 1px solid var(--wd-border);
  margin-left: -1px;
  background: var(--wd-bg);
  cursor: pointer;
}

.filter:first-child {
  margin-left: 0;
  border-radius: 4px 0 0 4px;
}

.filter:last-child {
  border-radius: 0 4px 4px 0;
}

.filter[aria-pressed='true'] {
  position: relative;
  border-color: var(--wd-accent);
  background: var(--wd-accent-bg);
  color: var(--wd-accent);
  font-weight: 600;
}

.search {
  flex: 1 1 120px;
  min-width: 0;
  padding: 3px 7px;
  border: 1px solid var(--wd-border);
  border-radius: 4px;
  background: var(--wd-bg);
}

.entries {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
}

.empty {
  margin: 0;
  padding: 14px 12px;
  color: var(--wd-muted);
}

.entry {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  gap: 8px;
  align-items: start;
  padding: 3px 10px;
  border-bottom: 1px solid var(--wd-border);
}

.entry.level-error {
  background: var(--wd-error-bg);
}

.entry.level-warn {
  background: var(--wd-warn-bg);
}

.time {
  font-size: 11px;
}

.level {
  min-width: 38px;
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
}

.level-error .level {
  color: var(--wd-error);
}

.level-warn .level {
  color: var(--wd-warn);
}

.body p {
  margin: 0;
}

.text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.context {
  font-size: 11px;
}

.notice {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin: 0;
  padding: 5px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-warn-bg);
}

.summary {
  font-size: 11px;
}

.stack-toggle {
  padding: 0;
  border: 0;
  background: none;
  color: var(--wd-accent);
  cursor: pointer;
  font-size: 11px;
}

.stack {
  margin: 2px 0 2px 2px;
  padding: 0;
  list-style: none;
  font-size: 11px;
}

.stack li {
  overflow-wrap: anywhere;
  color: var(--wd-muted);
}

.frame {
  padding: 0;
  border: 0;
  background: none;
  color: var(--wd-accent);
  cursor: pointer;
  font-family: var(--wd-mono);
  font-size: 11px;
  text-align: left;
  text-decoration: underline;
  overflow-wrap: anywhere;
}

.count {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: var(--wd-bg-hover);
  font-size: 11px;
  font-weight: 600;
  text-align: center;
}
</style>
