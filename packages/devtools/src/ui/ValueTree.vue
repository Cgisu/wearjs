<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { expandToDepth, flattenValue, leafInputText, leafKind, parseLeafInput } from '../model'
import type { LeafKind, ValueRow } from '../model'

const props = withDefaults(
  defineProps<{
    value: unknown
    /** Top-level keys marked as changed by the latest change. */
    changed?: readonly string[]
    /** Levels opened initially; 1 opens the containers listed directly under the root. */
    initialDepth?: number
    /** Primitive leaves can be edited in place. */
    editable?: boolean
    label?: string
  }>(),
  { changed: () => [], initialDepth: 1, editable: false, label: 'Value' },
)

const emit = defineEmits<{
  /** A validated edit: the path of the leaf and its new value. */
  edit: [segments: readonly string[], value: unknown]
}>()

const uid = useId()
const root = ref<HTMLElement>()
const input = ref<HTMLInputElement[]>()

// What the user opened or closed relative to the initial depth.
const toggled = shallowRef<ReadonlySet<string>>(new Set())
const expanded = computed(() => {
  const open = new Set(expandToDepth(props.value, props.initialDepth))
  for (const path of toggled.value) {
    if (!open.delete(path)) {
      open.add(path)
    }
  }
  return open
})
const rows = computed(() => flattenValue(props.value, expanded.value))

const active = ref<string | null>(null)
const activeIndex = computed(() => rows.value.findIndex(row => row.path === active.value))
const rowId = (index: number): string => `${uid}-r${index}`
const activeId = computed(() => (activeIndex.value === -1 ? undefined : rowId(activeIndex.value)))

interface Editing {
  path: string
  segments: readonly string[]
  kind: LeafKind
  text: string
  original: unknown
}
const editing = ref<Editing | null>(null)
const problem = ref('')

// An edit ends when the leaf disappears from the value.
watch(rows, list => {
  if (editing.value && !list.some(row => row.path === editing.value?.path)) {
    cancel()
  }
  if (active.value !== null && !list.some(row => row.path === active.value)) {
    active.value = null
  }
})

function toggle(row: ValueRow): void {
  const next = new Set(toggled.value)
  if (!next.delete(row.path)) {
    next.add(row.path)
  }
  toggled.value = next
}

function setOpen(row: ValueRow, open: boolean): void {
  if (row.expandable && row.expanded !== open) {
    toggle(row)
  }
}

const editableKind = (row: ValueRow): LeafKind | undefined =>
  props.editable && row.kind !== 'more' ? leafKind(row.value) : undefined

function begin(row: ValueRow): void {
  const kind = editableKind(row)
  if (kind === undefined) {
    return
  }
  active.value = row.path
  problem.value = ''
  editing.value = {
    path: row.path,
    segments: row.segments,
    kind,
    text: leafInputText(row.value),
    original: row.value,
  }
  void nextTick(() => {
    input.value?.[0]?.focus()
    input.value?.[0]?.select()
  })
}

function cancel(): void {
  editing.value = null
  problem.value = ''
  void nextTick(() => root.value?.focus())
}

function commit(): void {
  const current = editing.value
  if (!current) {
    return
  }
  const parsed = parseLeafInput(current.kind, current.text)
  if (!parsed.ok) {
    problem.value = parsed.message
    return
  }
  const unchanged = Object.is(parsed.value, current.original)
  const segments = current.segments
  cancel()
  if (!unchanged) {
    emit('edit', segments, parsed.value)
  }
}

function select(row: ValueRow): void {
  active.value = row.path
}

function move(index: number): void {
  const row = rows.value[Math.max(0, Math.min(index, rows.value.length - 1))]
  if (row) {
    active.value = row.path
    void nextTick(() =>
      root.value?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }),
    )
  }
}

function onKey(event: KeyboardEvent): void {
  if (event.target instanceof HTMLInputElement) {
    return
  }
  const list = rows.value
  const index = activeIndex.value
  const row = index === -1 ? undefined : list[index]
  let handled = true
  switch (event.key) {
    case 'ArrowDown':
      move(index === -1 ? 0 : index + 1)
      break
    case 'ArrowUp':
      move(index === -1 ? 0 : index - 1)
      break
    case 'Home':
      move(0)
      break
    case 'End':
      move(list.length - 1)
      break
    case 'ArrowRight':
      if (row?.expandable && !row.expanded) {
        setOpen(row, true)
      } else if (row?.expanded) {
        move(index + 1)
      }
      break
    case 'ArrowLeft':
      if (row?.expanded) {
        setOpen(row, false)
      } else if (row) {
        for (let i = index - 1; i >= 0; i--) {
          if (list[i].depth < row.depth) {
            move(i)
            break
          }
        }
      }
      break
    case 'Enter':
    case 'F2':
      if (row && editableKind(row) !== undefined) {
        begin(row)
      } else if (row?.expandable) {
        toggle(row)
      } else {
        handled = false
      }
      break
    default:
      handled = false
  }
  if (handled) {
    event.preventDefault()
  }
}

const isChanged = (row: ValueRow): boolean => row.depth === 0 && props.changed.includes(row.key)
</script>

<template>
  <div
    ref="root"
    class="vt"
    role="tree"
    tabindex="0"
    :aria-label="label"
    :aria-activedescendant="activeId"
    @keydown="onKey"
  >
    <p v-if="rows.length === 0" class="vt-empty wd-muted">Empty.</p>
    <template v-for="(row, index) in rows" :key="row.path + row.kind">
      <div
        :id="rowId(index)"
        class="vt-row"
        :class="{
          selected: row.path === active,
          changed: isChanged(row),
          more: row.kind === 'more',
        }"
        role="treeitem"
        :aria-level="row.depth + 1"
        :aria-expanded="row.expandable ? row.expanded : undefined"
        :aria-selected="row.path === active"
        :style="{ paddingLeft: `${6 + row.depth * 14}px` }"
        @click="select(row)"
        @dblclick="begin(row)"
      >
        <span
          class="twisty"
          :class="{ open: row.expanded, leaf: !row.expandable }"
          aria-hidden="true"
          @click.stop="row.expandable && toggle(row)"
        ></span>
        <span v-if="row.kind !== 'more' && row.key !== ''" class="key wd-mono">{{ row.key }}</span>
        <span v-if="isChanged(row)" class="mark" title="Changed by the latest change">
          <span class="wd-sr">changed</span>
        </span>
        <input
          v-if="editing && editing.path === row.path"
          ref="input"
          v-model="editing.text"
          class="wd-input vt-input wd-mono"
          :aria-label="`New value for ${row.key} (${editing.kind})`"
          :aria-invalid="problem !== ''"
          @keydown.enter.prevent.stop="commit"
          @keydown.esc.prevent.stop="cancel"
        />
        <span v-else class="val wd-mono" :class="`kind-${row.kind}`" :title="row.full">{{
          row.preview
        }}</span>
        <button
          v-if="!editing && row.path === active && editableKind(row) !== undefined"
          type="button"
          class="wd-btn vt-edit"
          :aria-label="`Edit ${row.key}`"
          @click.stop="begin(row)"
        >
          Edit
        </button>
      </div>
      <p
        v-if="editing && editing.path === row.path && problem !== ''"
        class="wd-problem"
        role="alert"
        :style="{ paddingLeft: `${22 + row.depth * 14}px` }"
      >
        {{ problem }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.vt {
  min-width: 0;
  padding: 4px 0;
}

.vt-empty {
  margin: 0;
  padding: 4px 10px;
}

.vt-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-height: 22px;
  padding: 1px 8px 1px 6px;
  white-space: nowrap;
}

.vt-row:hover {
  background: var(--wd-bg-hover);
}

.vt-row.selected {
  background: var(--wd-accent-bg);
}

.vt-row.more {
  color: var(--wd-muted);
  font-style: italic;
}

.twisty {
  flex: none;
  width: 10px;
  height: 10px;
  align-self: center;
  cursor: pointer;
}

.twisty::before {
  content: '';
  display: block;
  width: 0;
  height: 0;
  margin: 1px 0 0 2px;
  border-style: solid;
  border-width: 4px 0 4px 6px;
  border-color: transparent transparent transparent var(--wd-muted);
}

.twisty.open::before {
  margin: 3px 0 0 0;
  border-width: 6px 4px 0 4px;
  border-color: var(--wd-muted) transparent transparent transparent;
}

.twisty.leaf::before {
  display: none;
}

.key {
  flex: none;
  color: var(--wd-fg);
}

.key::after {
  content: ':';
  color: var(--wd-muted);
}

.mark {
  flex: none;
  align-self: center;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--wd-warn);
}

.val {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kind-string {
  color: var(--wd-ok);
}

.kind-number {
  color: var(--wd-accent);
}

.kind-boolean,
.kind-null,
.kind-undefined {
  color: var(--wd-warn);
}

.kind-array,
.kind-object {
  color: var(--wd-muted);
}

.vt-input {
  flex: 1 1 80px;
  min-width: 0;
}

.vt-edit {
  flex: none;
  margin-left: auto;
  padding: 0 7px;
  font-size: 11px;
}

.wd-problem {
  margin: 0;
  padding-right: 8px;
  color: var(--wd-error);
  font-size: 11px;
}
</style>
