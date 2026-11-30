<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { describeNode, findNode, pathTo, resolveSelection, visibleNodes } from '../model'
import type { TreeNode } from '../model'
import { useDevtools } from './context'
import NodeDetails from './NodeDetails.vue'

const { adapter, snapshot } = useDevtools()

const tree = computed(() => snapshot.value.render?.tree ?? null)
const collapsed = shallowRef<ReadonlySet<string>>(new Set())
const selection = ref<{ path: string; type: string } | null>(null)
const outline = ref<HTMLElement>()

const rows = computed(() => visibleNodes(tree.value, collapsed.value))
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
    // Open every ancestor so the row exists.
    const next = new Set(collapsed.value)
    for (const ancestor of pathTo(tree.value, node.path).slice(0, -1)) {
      next.delete(ancestor.path)
    }
    collapsed.value = next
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
      if (current?.expanded) {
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
const activeId = computed(() => (selection.value ? rowId(selection.value.path) : undefined))
</script>

<template>
  <div class="tree">
    <section class="outline-pane" aria-label="Outline">
      <div
        v-if="tree"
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
          :class="{ selected: row.node.path === selection?.path }"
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
            @click.stop="row.expandable && setCollapsed(row.node.path, row.expanded)"
          ></span>
          <span class="type wd-mono">{{ row.node.type }}</span>
          <span v-if="row.node.label" class="label">{{ row.node.label }}</span>
          <span v-if="row.node.action" class="verb">{{ row.node.action.verb }}</span>
        </div>
      </div>
      <p v-else class="empty">
        {{
          snapshot.connection.status === 'connected'
            ? 'The app has not rendered a screen yet.'
            : 'Waiting for the app to connect.'
        }}
      </p>
    </section>

    <section class="details-pane" aria-label="Details">
      <NodeDetails v-if="details" :key="details.path" :details="details" />
      <p v-else class="empty">Select a node to see its props, schema and actions.</p>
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

.outline {
  min-height: 100%;
  padding: 4px 0;
}

.outline:focus-visible {
  outline-offset: -2px;
}

.row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-height: 22px;
  padding: 2px 8px 2px 6px;
  cursor: default;
  white-space: nowrap;
}

.row:hover {
  background: var(--wd-bg-hover);
}

.row.selected {
  background: var(--wd-accent-bg);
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
}

.empty {
  margin: 0;
  padding: 14px 12px;
  color: var(--wd-muted);
}
</style>
