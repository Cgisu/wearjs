<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { events, screen, showOn } from '../live-app'
import AppIcon from './AppIcon.vue'

const FILES = [
  { name: 'app.ts', icon: 'file-code' },
  { name: 'app.scenario.ts', icon: 'flask-conical' },
  { name: 'wear.config.json', icon: 'braces' },
]
const file = ref(0)
const files = ref<HTMLElement>()
const onApple = ref<HTMLElement>()
const onWear = ref<HTMLElement>()
const failed = ref(false)

const ring = computed(() => screen.value?.screen.body.find(node => node.type === 'progressRing'))
const tapped = computed(() => events.value.some(({ kind }) => kind === 'tap'))
const status = computed(() => {
  if (failed.value) return 'The example could not start in this browser.'
  if (file.value === 1) return 'The scenario taps the button on Node, once for each watch.'
  if (file.value === 2) return 'The settings of the app, checked by wear doctor.'
  return tapped.value ? `Tapped: ${ring.value?.label}` : 'Tap a watch to run onTap.'
})

/* The marks around the watches, 60 as on a dial; the ring's value lights them. */
const MARKS = 60
const marks = ref<SVGSVGElement>()
const outline = ref('')
const lit = ref(0)
/** Dashes for `count` marks, every `every` units of a path that is 60 long. */
const dashes = (count: number, every: number): string => {
  const mark = `0.07 ${every - 0.07}`
  return `${Array.from({ length: Math.ceil(count / every) }, () => mark).join(' ')} 0 ${MARKS}`
}
function drawOutline(): void {
  const { width, height } = marks.value!.getBoundingClientRect()
  if (width === 0) return
  const [edge, r] = [17, 34]
  const [right, bottom, middle] = [width - edge, height - edge, width / 2]
  const turn = (x: number, y: number): string => `A${r} ${r} 0 0 1 ${x} ${y}`
  outline.value =
    `M${middle} ${edge}H${right - r}${turn(right, edge + r)}V${bottom - r}` +
    `${turn(right - r, bottom)}H${edge + r}${turn(edge, bottom - r)}V${edge + r}` +
    `${turn(edge + r, edge)}H${middle}`
}

const STEP_MS = 26
const FLASH_MS = 700
let stepping: ReturnType<typeof setInterval> | undefined
let flashing: ReturnType<typeof setTimeout> | undefined
watch(ring, now => {
  const target = Math.round((now?.value ?? 0) * MARKS)
  clearInterval(stepping)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    lit.value = target
    return
  }
  stepping = setInterval(() => {
    if (lit.value === target) clearInterval(stepping)
    else lit.value += lit.value < target ? 1 : -1
  }, STEP_MS)
})
/* The line that ran. */
watch(events, ([latest]) => {
  if (latest?.kind !== 'tap') return
  const lines = [...files.value!.querySelectorAll('.line')]
  const line = lines.find(each => each.textContent?.includes('onTap'))
  line?.classList.add('ran')
  clearTimeout(flashing)
  flashing = setTimeout(() => line?.classList.remove('ran'), FLASH_MS)
})

const stops: (() => void)[] = []
onMounted(async () => {
  const observer = new ResizeObserver(drawOutline)
  observer.observe(marks.value!)
  stops.push(() => observer.disconnect())
  try {
    stops.push(await showOn(onApple.value!, 'watchos'), await showOn(onWear.value!, 'wearos'))
  } catch {
    failed.value = true
  }
})
onUnmounted(() => {
  clearInterval(stepping)
  clearTimeout(flashing)
  for (const stop of stops) stop()
})
</script>

<template>
  <div class="stage">
    <div class="editor box numbered">
      <div class="bar">
        <div role="tablist" aria-label="Files">
          <button
            v-for="(each, index) in FILES"
            :key="each.name"
            type="button"
            role="tab"
            :aria-selected="file === index"
            @click="file = index"
          >
            <AppIcon :name="each.icon" />{{ each.name }}
          </button>
        </div>
        <button type="button" class="ib copy" data-copy data-tip="Copy" aria-label="Copy" />
      </div>
      <div ref="files" class="files" :data-file="file"><slot /></div>
      <p class="status" role="status">
        <AppIcon :name="tapped ? 'mouse-pointer-click' : 'info'" />{{ status }}
      </p>
    </div>
    <div class="dial">
      <svg ref="marks" aria-hidden="true">
        <path :d="outline" pathLength="60" stroke-width="9" :stroke-dasharray="dashes(60, 1)" />
        <path :d="outline" pathLength="60" stroke-width="16" :stroke-dasharray="dashes(60, 5)" />
        <g class="lit">
          <path :d="outline" pathLength="60" stroke-width="9" :stroke-dasharray="dashes(lit, 1)" />
          <path :d="outline" pathLength="60" stroke-width="16" :stroke-dasharray="dashes(lit, 5)" />
        </g>
      </svg>
      <div class="pick watch-pick" role="group" aria-label="Watch">
        <button type="button" data-choose="watch:watchos" aria-pressed="true">
          <AppIcon name="watchos" />Apple Watch
        </button>
        <button type="button" data-choose="watch:wearos" aria-pressed="false">
          <AppIcon name="wearos" />Wear OS
        </button>
      </div>
      <div class="watches">
        <figure data-on="watchos">
          <div ref="onApple" class="live" />
          <figcaption><AppIcon name="watchos" />Apple Watch <span>SwiftUI</span></figcaption>
        </figure>
        <figure data-on="wearos">
          <div ref="onWear" class="live" />
          <figcaption><AppIcon name="wearos" />Wear OS <span>Compose</span></figcaption>
        </figure>
      </div>
    </div>
  </div>
</template>
