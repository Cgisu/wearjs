<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { clampSplit, splitKey, storedSplit } from '../model'
import { useDevtools } from './context'

/**
 * Two panes with a divider that a pointer or the keyboard moves. Side by side
 * where there is room, one above the other where there is not; each layout
 * keeps its own position. Each pane scrolls on its own and never draws over
 * the other.
 */
const props = withDefaults(
  defineProps<{
    /** Names the stored positions. */
    name: string
    /** The first pane's share, in percent, side by side and stacked. */
    initial?: readonly [number, number]
    /** The least width of each pane side by side, in pixels. */
    min?: readonly [number, number]
    /** From this width on the panes stand side by side. */
    wide?: number
    /** Show the first pane only; the second keeps its place for later. */
    single?: boolean
    /** What the divider resizes, for assistive technology. */
    label: string
  }>(),
  {
    initial: () => [60, 55] as const,
    min: () => [240, 220] as const,
    wide: 640,
    single: false,
  },
)

const MIN_HEIGHTS = [96, 96] as const

const { adapter } = useDevtools()
const root = ref<HTMLElement>()
const size = ref({ width: 0, height: 0 })
const row = computed(() => size.value.width === 0 || size.value.width >= props.wide)
const layout = computed(() => (row.value ? 0 : 1))
const key = (index: number): string => `split:${props.name}${index === 0 ? '' : ':stacked'}`
const wanted = ref<[number, number]>([
  storedSplit(adapter.storage.get(key(0)), props.initial[0]),
  storedSplit(adapter.storage.get(key(1)), props.initial[1]),
])
const limits = computed(() => ({
  total: row.value ? size.value.width : size.value.height,
  min: row.value ? props.min : MIN_HEIGHTS,
}))
const percent = computed(() => clampSplit(wanted.value[layout.value], limits.value))

function moveTo(next: number, store = true): void {
  const at = clampSplit(next, limits.value)
  const index = layout.value
  wanted.value = index === 0 ? [at, wanted.value[1]] : [wanted.value[0], at]
  if (store) {
    adapter.storage.set(key(index), String(Math.round(at * 10) / 10))
  }
}

const dragging = ref(false)
function start(event: PointerEvent): void {
  if (event.button !== 0) {
    return
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  dragging.value = true
  event.preventDefault()
}
function drag(event: PointerEvent): void {
  const box = root.value?.getBoundingClientRect()
  if (!dragging.value || !box) {
    return
  }
  const at = row.value
    ? (event.clientX - box.left) / box.width
    : (event.clientY - box.top) / box.height
  moveTo(at * 100, false)
}
function stop(): void {
  if (dragging.value) {
    dragging.value = false
    moveTo(percent.value)
  }
}
function onKey(event: KeyboardEvent): void {
  const next = splitKey(event.key, percent.value)
  if (next !== undefined) {
    event.preventDefault()
    moveTo(next)
  }
}
const reset = (): void => moveTo(props.initial[layout.value])

let observer: ResizeObserver | undefined
onMounted(() => {
  if (typeof ResizeObserver === 'function' && root.value) {
    observer = new ResizeObserver(entries => {
      const box = entries[entries.length - 1].contentRect
      // A hidden panel has no size; the last one stays.
      if (box.width > 0) {
        size.value = { width: box.width, height: box.height }
      }
    })
    observer.observe(root.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="root" class="split" :class="{ 'split-row': row, dragging }">
    <div class="split-pane" :style="single ? undefined : { flexBasis: `${percent}%` }">
      <slot name="first"></slot>
    </div>
    <template v-if="!single">
      <div
        class="split-grip"
        role="separator"
        tabindex="0"
        :aria-orientation="row ? 'vertical' : 'horizontal'"
        :aria-label="label"
        :aria-valuenow="Math.round(percent)"
        aria-valuemin="0"
        aria-valuemax="100"
        title="Drag to resize. Double-click for the first size."
        @pointerdown="start"
        @pointermove="drag"
        @pointerup="stop"
        @pointercancel="stop"
        @keydown="onKey"
        @dblclick="reset"
      ></div>
      <div class="split-pane split-rest">
        <slot name="second"></slot>
      </div>
    </template>
  </div>
</template>

<style scoped>
.split {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.split.split-row {
  flex-direction: row;
}

.split.dragging {
  user-select: none;
}

.split-pane {
  flex: 0 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  /* What a pane keeps in sight (a heading, a toolbar) stays under the divider. */
  isolation: isolate;
}

.split-pane:only-child {
  flex: 1 1 0;
}

.split-rest {
  flex: 1 1 0;
}

/* A line to look at with a wider strip to grab. */
.split-grip {
  position: relative;
  z-index: 1;
  flex: 0 0 9px;
  margin: -4px 0;
  cursor: row-resize;
  touch-action: none;
}

.split-row > .split-grip {
  margin: 0 -4px;
  cursor: col-resize;
}

.split-grip::before {
  content: '';
  position: absolute;
  inset: 4px 0;
  background: var(--wd-border);
}

.split-row > .split-grip::before {
  inset: 0 4px;
}

.split-grip:hover::before,
.dragging > .split-grip::before {
  inset: 3px 0;
  background: var(--wd-accent);
}

.split-row > .split-grip:hover::before,
.split-row.dragging > .split-grip::before {
  inset: 0 3px;
}
</style>
