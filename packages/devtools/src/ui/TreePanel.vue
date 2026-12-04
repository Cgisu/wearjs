<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  countNodes,
  describeNode,
  emptyState,
  filterTree,
  findNode,
  pathTo,
  resolveSelection,
  treeShown,
  treeWarnings,
  visibleNodes,
  warningSummary,
} from '../model'
import type { TreeNode } from '../model'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'
import NodeDetails from './NodeDetails.vue'

const { adapter, snapshot } = useDevtools()

// An app of another render-tree schema: its renders are recorded, the tree is not shown.
const tree = computed(() =>
  treeShown(snapshot.value) ? (snapshot.value.render?.tree ?? null) : null,
)
const collapsed = shallowRef<ReadonlySet<string>>(new Set())
const selection = ref<{ path: string; type: string } | null>(null)
const outline = ref<HTMLElement>()
const filterInput = ref<HTMLInputElement>()

// Filter by text, and optionally to the nodes with warnings.
const query = ref('')
const warningsOnly = ref(false)
const warnings = computed(() => treeWarnings(tree.value))
const warningCount = computed(() => warnings.value.size)
const filter = computed(() =>
  filterTree(tree.value, query.value, {
    only: warningsOnly.value ? node => warnings.value.has(node.path) : undefined,
  }),
)
const filtering = computed(() => filter.value !== null)
const filterStatus = computed(() => {
  const result = filter.value
  if (!result) {
    return ''
  }
  const n = result.matches.size
  return n === 0 ? 'No nodes match.' : `${n} of ${countNodes(tree.value)} nodes match.`
})
watch(warningCount, count => {
  if (count === 0) {
    warningsOnly.value = false
  }
})

const rows = computed(() => visibleNodes(tree.value, collapsed.value, filter.value))
const selectedNode = computed(() =>
  selection.value ? findNode(tree.value, selection.value.path) : undefined,
)
const details = computed(() => (selectedNode.value ? describeNode(selectedNode.value) : undefined))
const selectedIndex = computed(() =>
  rows.value.findIndex(row => row.node.path === selection.value?.path),
)

// A new render keeps the selection while the same path still holds the same
// type of node.
watch(tree, next => {
  const kept = resolveSelection(next, selection.value)
  if (kept === null) {
    selection.value = null
  }
})

watch(
  () => selection.value?.path ?? null,
  path => adapter.highlight?.(path),
)

function setCollapsed(path: string, value: boolean): void {
  const next = new Set(collapsed.value)
  if (value) {
    next.add(path)
  } else {
    next.delete(path)
  }
  collapsed.value = next
}

function select(node: TreeNode, reveal = false): void {
  selection.value = { path: node.path, type: node.type }
  if (reveal) {
    // Open every ancestor so the row exists; a filter that hides it is cleared.
    const next = new Set(collapsed.value)
    for (const ancestor of pathTo(tree.value, node.path).slice(0, -1)) {
      next.delete(ancestor.path)
    }
    collapsed.value = next
    if (filter.value && !filter.value.shown.has(node.path)) {
      clearFilter()
    }
  }
  void nextTick(() => {
    outline.value?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  })
}

function onKey(event: KeyboardEvent): void {
  const list = rows.value
  const index = selectedIndex.value
  const current = index === -1 ? undefined : list[index]
  let handled = true
  switch (event.key) {
    case 'ArrowDown':
      if (list.length > 0) {
        select(list[Math.min(index + 1, list.length - 1)].node)
      }
      break
    case 'ArrowUp':
      if (list.length > 0) {
        select(list[Math.max(index - 1, 0)].node)
      }
      break
    case 'Home':
      if (list.length > 0) {
        select(list[0].node)
      }
      break
    case 'End':
      if (list.length > 0) {
        select(list[list.length - 1].node)
      }
      break
    case 'ArrowRight':
      if (current?.expandable && !current.expanded) {
        setCollapsed(current.node.path, false)
      } else if (current?.expanded) {
        select(list[index + 1].node)
      }
      break
    case 'ArrowLeft':
      // While filtering every shown node stays open, so Left goes to the parent.
      if (current?.expanded && !filtering.value) {
        setCollapsed(current.node.path, true)
      } else if (current) {
        for (let i = index - 1; i >= 0; i--) {
          if (list[i].depth < current.depth) {
            select(list[i].node)
            break
          }
        }
      }
      break
    default:
      handled = false
  }
  if (handled) {
    event.preventDefault()
  }
}

const isField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/** `/`, or Ctrl+F and Cmd+F, focuses the filter while focus is inside the panel. */
function onPanelKey(event: KeyboardEvent): void {
  const find = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f'
  const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey
  if (find || (slash && !isField(event.target))) {
    event.preventDefault()
    filterInput.value?.focus()
    filterInput.value?.select()
  }
}

/** Escape clears the filter; with nothing to clear, the key is left to the host. */
function onFilterKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (query.value !== '' || warningsOnly.value) {
      event.preventDefault()
      event.stopPropagation()
      clearFilter()
    }
  } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
    const first = rows.value.find(row => row.match)
    if (first) {
      event.preventDefault()
      select(first.node)
      outline.value?.focus()
    }
  }
}

function clearFilter(): void {
  query.value = ''
  warningsOnly.value = false
}

let stopPicks: (() => void) | undefined
onMounted(() => {
  stopPicks = adapter.onPreviewSelect?.(path => {
    const node = findNode(tree.value, path)
    if (node) {
      select(node, true)
    }
  })
})
onBeforeUnmount(() => {
  stopPicks?.()
  adapter.highlight?.(null)
})

const rowId = (path: string): string => `wd-node-${path.replace(/\./g, '-')}`
const activeId = computed(() =>
  selection.value && selectedIndex.value !== -1 ? rowId(selection.value.path) : undefined,
)
const markOf = (path: string): string | undefined => {
  const found = warnings.value.get(path)
  return found ? warningSummary(found) : undefined
}
</script>

<template>
  <div class="tree" @keydown="onPanelKey">
    <section class="outline-pane" aria-label="Outline">
      <div v-if="tree" class="filter-bar">
        <input
          ref="filterInput"
          v-model="query"
          class="wd-input filter"
          type="search"
          placeholder="Filter nodes"
          aria-label="Filter nodes by type, label or value"
          aria-keyshortcuts="/ Control+F Meta+F"
          title="Filter nodes (/ or Ctrl+F). Escape clears it."
          spellcheck="false"
          autocomplete="off"
          @keydown="onFilterKey"
        />
        <button
          v-if="warningCount > 0"
          type="button"
          class="wd-chip warn-chip"
          :aria-pressed="warningsOnly"
          title="Show only the nodes with warnings"
          @click="warningsOnly = !warningsOnly"
        >
          <span class="glyph" aria-hidden="true">▲</span>
          {{ warningCount }} {{ warningCount === 1 ? 'warning' : 'warnings' }}
        </button>
        <span class="filter-status wd-muted" role="status">{{ filterStatus }}</span>
      </div>
      <div
        v-if="tree && rows.length > 0"
        ref="outline"
        class="outline"
        role="tree"
        tabindex="0"
        aria-label="Render tree"
        :aria-activedescendant="activeId"
        @keydown="onKey"
      >
        <div
          v-for="row in rows"
          :id="rowId(row.node.path)"
          :key="row.node.path"
          class="row"
          :class="{ selected: row.node.path === selection?.path, hit: filtering && row.match }"
          role="treeitem"
          :aria-level="row.depth + 1"
          :aria-expanded="row.expandable ? row.expanded : undefined"
          :aria-selected="row.node.path === selection?.path"
          :style="{ paddingLeft: `${6 + row.depth * 14}px` }"
          @click="select(row.node)"
          @mouseenter="adapter.highlight?.(row.node.path)"
          @mouseleave="adapter.highlight?.(selection?.path ?? null)"
        >
          <span
            class="twisty"
            :class="{ open: row.expanded, leaf: !row.expandable }"
            aria-hidden="true"
            @click.stop="row.expandable && !filtering && setCollapsed(row.node.path, row.expanded)"
          ></span>
          <span class="type wd-mono">{{ row.node.type }}</span>
          <span v-if="row.node.label" class="label">{{ row.node.label }}</span>
          <span v-if="row.node.action" class="verb">{{ row.node.action.verb }}</span>
          <template v-if="markOf(row.node.path)">
            <span class="mark" :title="markOf(row.node.path)" aria-hidden="true">▲</span>
            <span class="wd-sr">{{ markOf(row.node.path) }}</span>
          </template>
        </div>
      </div>
      <div v-else-if="tree" class="wd-empty-state">
        <p class="wd-empty-title">No nodes match the filter.</p>
        <p class="wd-empty-step">
          Filter by a node type such as <span class="wd-mono">button</span>, or by a word on the
          screen.
          <button type="button" class="wd-btn" @click="clearFilter">Clear the filter</button>
        </p>
      </div>
      <EmptyState v-else :state="emptyState('tree', snapshot)" />
    </section>

    <section class="details-pane" aria-label="Details">
      <NodeDetails v-if="details" :key="details.path" :details="details" />
      <p v-else-if="tree" class="empty">Select a node to see its props, schema and warnings.</p>
    </section>
  </div>
</template>

<style scoped>
/* The panel element in the shell is the size container: an element cannot
   answer a container query about itself. */
.tree {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 45%) minmax(0, 1fr);
  min-height: 0;
}

@container (min-width: 640px) {
  .tree {
    grid-template-columns: minmax(240px, 5fr) minmax(300px, 6fr);
    grid-template-rows: minmax(0, 1fr);
  }

  .outline-pane {
    border-bottom: 0;
    border-right: 1px solid var(--wd-border);
  }
}

.outline-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  border-bottom: 1px solid var(--wd-border);
}

.details-pane {
  min-height: 0;
  min-width: 0;
  overflow: auto;
}

.filter-bar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 5px 8px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg);
}

.filter {
  flex: 1 1 140px;
  min-width: 0;
}

.warn-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--wd-warn);
}

.glyph {
  font-size: 9px;
}

.filter-status {
  font-size: 11px;
}

.filter-status:empty {
  display: none;
}

.outline {
  flex: 1 0 auto;
  padding: 4px 0;
}

.outline:focus-visible {
  outline-offset: calc(-1 * var(--wd-focus-width));
}

.row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 8px 0 6px;
  cursor: default;
  white-space: nowrap;
}

.row:hover {
  background: var(--wd-bg-hover);
}

.row.selected {
  background: var(--wd-brand-bg);
  box-shadow: inset 2px 0 0 var(--wd-brand);
}

.wd-root[data-contrast='more'] .row.selected {
  outline: 1px solid var(--wd-fg);
  outline-offset: -1px;
  font-weight: 600;
}

@media (forced-colors: active) {
  .row.selected {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}

/* While filtering, a match is set in bold; its ancestors keep their normal
   weight and colour, so contrast stays as it is and the cue is not colour. */
.row.hit .type,
.row.hit .label {
  font-weight: 700;
}

.row.hit .label {
  color: var(--wd-fg);
}

.twisty {
  flex: none;
  width: 10px;
  height: 10px;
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

.type {
  color: var(--wd-accent);
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--wd-muted);
}

.verb {
  margin-left: auto;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--wd-bg-alt);
  border: 1px solid var(--wd-border);
  color: var(--wd-muted);
  font-size: 11px;
  line-height: 15px;
}

.mark {
  flex: none;
  color: var(--wd-warn);
  font-size: 10px;
  cursor: help;
}

.verb + .mark {
  margin-left: 0;
}

.row > .label + .mark,
.row > .type + .mark {
  margin-left: auto;
}

.empty {
  margin: 0;
  padding: 14px 12px;
  color: var(--wd-muted);
}
</style>
