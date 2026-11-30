<script setup lang="ts">
import type { RenderChart } from '../model'

defineProps<{
  chart: RenderChart
  /** Accessible name, including what the bars are. */
  label: string
}>()
</script>

<template>
  <svg
    class="chart"
    role="img"
    :aria-label="label"
    :viewBox="`0 0 ${chart.width} ${chart.height}`"
    preserveAspectRatio="none"
  >
    <rect class="frame" x="0" y="0" :width="chart.width" :height="chart.height" />
    <rect
      v-for="bar in chart.bars"
      :key="bar.renderId"
      class="bar"
      :class="{ over: bar.over }"
      :x="bar.x"
      :y="bar.y"
      :width="bar.width"
      :height="bar.height"
    >
      <title>{{ bar.title }}</title>
    </rect>
    <line
      v-if="chart.limitY !== null"
      class="limit"
      x1="0"
      :x2="chart.width"
      :y1="chart.limitY"
      :y2="chart.limitY"
    />
  </svg>
</template>

<style scoped>
.chart {
  display: block;
  width: 100%;
  height: 64px;
}

.frame {
  fill: var(--wd-bg-alt);
  stroke: var(--wd-border);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.bar {
  fill: var(--wd-accent);
}

.bar.over {
  fill: var(--wd-error);
}

.limit {
  stroke: var(--wd-warn);
  stroke-dasharray: 4 3;
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
</style>
