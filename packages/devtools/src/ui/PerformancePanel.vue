<script setup lang="ts">
import { computed } from 'vue'
import {
  emptyState,
  formatBytes,
  formatTime,
  performanceWarnings,
  renderChart,
  slowestCalls,
} from '../model'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'
import BarChart from './BarChart.vue'

const { snapshot, session, thresholds } = useDevtools()

const stats = computed(() => snapshot.value.performance)
const renders = computed(() => snapshot.value.renders)
const warnings = computed(() => performanceWarnings(snapshot.value, thresholds))
const bytesChart = computed(() => renderChart(renders.value, 'bytes', thresholds))
const timeChart = computed(() => renderChart(renders.value, 'durationMs', thresholds))
const slowest = computed(() => slowestCalls(snapshot.value.bridge.calls, 5))

const ms = (value: number): string => `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`

const figures = computed(() => [
  { name: 'Renders', value: String(stats.value.renderCount) },
  { name: 'Last second', value: String(stats.value.rendersLastSecond) },
  { name: 'Payload, average', value: formatBytes(Math.round(stats.value.averageBytes)) },
  { name: 'Payload, maximum', value: formatBytes(stats.value.maxBytes) },
  { name: 'Render time, average', value: ms(stats.value.averageDurationMs) },
  { name: 'Render time, maximum', value: ms(stats.value.maxDurationMs) },
])

function clear(): void {
  session.clear('performance')
  session.clear('renders')
}
</script>

<template>
  <div class="perf">
    <div class="toolbar">
      <span class="wd-muted">
        Limits: payload {{ formatBytes(thresholds.payloadBytes) }}, render
        {{ thresholds.renderMs }} ms, {{ thresholds.rendersPerSecond }} renders per second, bridge
        call {{ thresholds.bridgeCallMs }} ms.
      </span>
      <button type="button" class="wd-btn" @click="clear">Clear</button>
    </div>

    <EmptyState v-if="stats.renderCount === 0" :state="emptyState('performance', snapshot)" />

    <template v-else>
      <dl class="figures">
        <div v-for="figure in figures" :key="figure.name" class="figure">
          <dt class="wd-muted">{{ figure.name }}</dt>
          <dd class="wd-mono">{{ figure.value }}</dd>
        </div>
      </dl>

      <div class="charts">
        <figure class="chart-box">
          <figcaption>
            Payload per render
            <span class="wd-muted">
              (peak {{ formatBytes(Math.round(bytesChart.max)) }}, dashed line
              {{ formatBytes(thresholds.payloadBytes) }})
            </span>
          </figcaption>
          <BarChart
            :chart="bytesChart"
            :label="`Payload size of the last ${renders.length} renders, oldest first`"
          />
        </figure>
        <figure class="chart-box">
          <figcaption>
            Render time
            <span class="wd-muted">
              (peak {{ ms(timeChart.max) }}, dashed line {{ thresholds.renderMs }} ms)
            </span>
          </figcaption>
          <BarChart
            :chart="timeChart"
            :label="`Build time of the last ${renders.length} renders, oldest first`"
          />
        </figure>
      </div>
    </template>

    <section aria-label="Warnings">
      <h3 class="wd-heading">Warnings ({{ warnings.length }})</h3>
      <p v-if="warnings.length === 0" class="wd-empty">
        Nothing crosses a limit in the recorded renders and calls.
      </p>
      <ul v-else class="warnings">
        <li v-for="warning in warnings" :key="warning.kind">
          <span class="wd-pill wd-pill-warn">{{ warning.kind }}</span>
          <span>{{ warning.message }}</span>
        </li>
      </ul>
    </section>

    <section aria-label="Slowest bridge calls">
      <h3 class="wd-heading">Slowest bridge calls</h3>
      <p v-if="slowest.length === 0" class="wd-empty">
        No completed bridge calls with a duration yet.
      </p>
      <ol v-else class="slowest">
        <li v-for="call in slowest" :key="call.id + ':' + call.at">
          <span class="wd-mono wd-muted time">{{ formatTime(call.at) }}</span>
          <span class="wd-mono name">{{ call.plugin }}.{{ call.method }}</span>
          <span v-if="call.error !== undefined" class="wd-pill wd-pill-bad">error</span>
          <span
            class="wd-mono dur"
            :class="{ over: (call.durationMs ?? 0) > thresholds.bridgeCallMs }"
          >
            {{ ms(call.durationMs ?? 0) }}
          </span>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.perf {
  min-height: 0;
  overflow: auto;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg-alt);
}

.figures {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  margin: 0;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-border);
}

.figure {
  padding: 5px 10px;
  background: var(--wd-bg);
}

.figure dt {
  font-size: 11px;
}

.figure dd {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

@container (min-width: 560px) {
  .figures {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .charts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container (min-width: 900px) {
  .figures {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

.charts {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--wd-border);
}

.chart-box {
  margin: 0;
  min-width: 0;
}

.chart-box figcaption {
  margin-bottom: 3px;
  font-weight: 600;
}

.chart-box figcaption span {
  font-weight: 400;
}

.warnings,
.slowest {
  margin: 0;
  padding: 0;
  list-style: none;
}

.warnings li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-warn-bg);
}

.warnings .wd-pill {
  flex: none;
  background: var(--wd-bg);
}

.slowest li {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 3px 10px;
  border-bottom: 1px solid var(--wd-border);
}

.time {
  font-size: 11px;
}

.name {
  min-width: 0;
  overflow-wrap: anywhere;
}

.dur {
  margin-left: auto;
  font-weight: 600;
}

.dur.over {
  color: var(--wd-warn);
}
</style>
