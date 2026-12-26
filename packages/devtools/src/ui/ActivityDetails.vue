<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  activityKindTitle,
  activityText,
  describeFrame,
  describeOutcome,
  formatBytes,
  formatDuration,
  formatTime,
  groupFrames,
  isUnmappedFrame,
  openTarget,
  unmappedMessage,
} from '../model'
import type { ActivityItem } from '../model'
import { useDevtools } from './context'
import CopyButton from './CopyButton.vue'
import { useOpenFrame } from './open-frame'
import { useSimulate } from './simulate'
import ValueTree from './ValueTree.vue'

const props = defineProps<{ item: ActivityItem }>()
const emit = defineEmits<{ close: [] }>()

const { snapshot } = useDevtools()
const { canOpen, open, notice, dismiss } = useOpenFrame()
const simulate = useSimulate()

const tap = computed(() => (props.item.source.kind === 'tap' ? props.item.source.entry : undefined))
const call = computed(() =>
  props.item.source.kind === 'call' ? props.item.source.entry : undefined,
)
const request = computed(() =>
  props.item.source.kind === 'request' ? props.item.source.entry : undefined,
)
const event = computed(() =>
  props.item.source.kind === 'event' ? props.item.source.entry : undefined,
)
const log = computed(() => (props.item.source.kind === 'log' ? props.item.source.entry : undefined))
const frames = computed(() => (log.value ? groupFrames(log.value.stack) : undefined))
const libraryShown = ref(false)

const error = computed(() => call.value?.error ?? request.value?.error)
const waited = computed(() =>
  props.item.pending ? formatDuration(Math.max(0, snapshot.value.latestAt - props.item.at)) : '',
)
const facts = computed(() => {
  const list: { name: string; value: string }[] = [
    { name: 'Time', value: formatTime(log.value?.at ?? props.item.at) },
  ]
  const add = (name: string, value: string | undefined): void => {
    if (value !== undefined && value !== '') {
      list.push({ name, value })
    }
  }
  if (props.item.count > 1) {
    add('Latest', formatTime(props.item.at))
    add('Times', String(props.item.count))
  }
  if (props.item.status !== '' && !log.value) {
    add('Result', [props.item.status, props.item.code].filter(Boolean).join(' '))
  }
  if (props.item.durationMs !== undefined) {
    add('Duration', formatDuration(props.item.durationMs))
  }
  if (request.value?.requestBytes !== undefined) {
    add('Request body', formatBytes(request.value.requestBytes))
  }
  if (request.value?.responseBytes !== undefined) {
    add('Response body', formatBytes(request.value.responseBytes))
  }
  if (tap.value) {
    add('Outcome', describeOutcome(tap.value.outcome))
    add('Node', tap.value.nodeType)
    add('Handler', tap.value.handlerId)
  }
  return list
})
</script>

<template>
  <section class="detail" aria-label="Details">
    <header class="head">
      <h3 class="name wd-mono">
        {{ request ? `${request.method} ${request.url}` : item.title }}
      </h3>
      <CopyButton label="Copy the details" :text="() => activityText(item)" />
      <button
        type="button"
        class="wd-btn close"
        aria-label="Close the details"
        @click="emit('close')"
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" />
        </svg>
      </button>
    </header>

    <div v-if="error !== undefined" class="box bad">
      <p class="error-text">
        <strong v-if="item.code">{{ item.code }}: </strong>{{ request?.refused ?? error }}
      </p>
      <p v-if="request?.refused !== undefined">
        The app may only reach the hosts under network.allow in wear.config.json, with HTTPS. Add
        the host there if the app should reach it. A watch does not send a refused request, and does
        not follow a redirect to a refused address.
      </p>
    </div>
    <p v-else-if="item.pending" class="box" :class="{ warn: item.tone === 'warn' }">
      Waiting for an answer, {{ waited }} so far.
    </p>
    <p v-if="call?.simulated" class="box">
      Answered by the developer tools: the call did not reach the watch or the development fallback.
    </p>
    <p v-else-if="call?.fallback" class="box">
      Answered by the plugin's development fallback, in the browser preview.
    </p>
    <p v-if="notice" class="box warn" role="status">
      {{ notice }}
      <button type="button" class="wd-btn" @click="dismiss">Dismiss</button>
    </p>

    <dl class="facts">
      <template v-for="fact in facts" :key="fact.name">
        <dt>{{ fact.name }}</dt>
        <dd class="wd-mono">{{ fact.value }}</dd>
      </template>
    </dl>

    <template v-if="call">
      <h4 class="wd-sub">Arguments</h4>
      <ValueTree
        v-if="call.args !== undefined"
        :value="call.args"
        :initial-depth="2"
        label="Arguments"
      />
      <p v-else class="wd-note">No arguments.</p>
      <template v-if="!call.pending && call.error === undefined">
        <h4 class="wd-sub">Result</h4>
        <ValueTree
          v-if="call.result !== undefined"
          :value="call.result"
          :initial-depth="2"
          label="Result"
        />
        <p v-else class="wd-note">No result.</p>
      </template>
      <button
        v-if="simulate.show && call.plugin !== 'Ui'"
        type="button"
        class="wd-btn action"
        @click="simulate.show({ kind: 'answer', plugin: call.plugin, method: call.method })"
      >
        Make this call fail
      </button>
    </template>

    <template v-else-if="request">
      <h4 class="wd-sub">Request headers</h4>
      <ValueTree
        v-if="request.headers !== undefined"
        :value="request.headers"
        :initial-depth="1"
        label="Request headers"
      />
      <p v-else class="wd-note">No headers.</p>
      <h4 class="wd-sub">Request body</h4>
      <pre v-if="request.body !== undefined" class="wd-mono text">{{ request.body }}</pre>
      <p v-else class="wd-note">No body.</p>
      <p
        v-if="
          request.body !== undefined &&
          request.requestBytes !== undefined &&
          request.body.length < request.requestBytes
        "
        class="wd-note"
      >
        The first {{ request.body.length }} characters of {{ formatBytes(request.requestBytes) }}.
      </p>
      <p class="wd-note">The response body is not shown, only its size.</p>
    </template>

    <template v-else-if="event">
      <h4 class="wd-sub">Data</h4>
      <ValueTree
        v-if="event.data !== undefined"
        :value="event.data"
        :initial-depth="2"
        label="Data"
      />
      <p v-else class="wd-note">No data.</p>
      <button
        v-if="simulate.show"
        type="button"
        class="wd-btn action"
        @click="
          simulate.show({
            kind: 'event',
            plugin: event.plugin,
            event: event.event,
            data: event.data,
          })
        "
      >
        Send it again with changes
      </button>
    </template>

    <template v-else-if="tap && tap.value !== undefined">
      <h4 class="wd-sub">Value</h4>
      <ValueTree :value="tap.value" label="Value" />
    </template>

    <template v-else-if="log">
      <pre class="wd-mono text">{{ log.text }}</pre>
      <p v-if="log.context" class="wd-note">{{ log.context }}</p>
      <template v-if="frames && log.stack.length > 0">
        <h4 class="wd-sub">Stack</h4>
        <ol class="stack">
          <li v-for="(frame, index) in frames.shown" :key="index" class="wd-mono">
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
        <template v-if="frames.library.length > 0">
          <button
            type="button"
            class="wd-btn action"
            :aria-expanded="libraryShown"
            @click="libraryShown = !libraryShown"
          >
            {{ libraryShown ? 'Hide' : 'Show' }} library frames ({{ frames.library.length }})
          </button>
          <ol v-if="libraryShown" class="stack">
            <li v-for="(frame, index) in frames.library" :key="index" class="wd-mono">
              {{ describeFrame(frame) }}
            </li>
          </ol>
        </template>
      </template>
    </template>
    <span class="wd-sr">{{ activityKindTitle(item.kind) }}</span>
  </section>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 0 0 20px;
}

.detail > * {
  flex: none;
}

.head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--wd-border);
  background: var(--wd-bg);
}

.name {
  flex: 1 1 0;
  min-width: 0;
  max-height: 6.5em;
  margin: 3px 0 0;
  overflow: auto;
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.close {
  display: inline-flex;
  align-items: center;
  align-self: stretch;
  max-height: 29px;
}

.box {
  margin: 0 12px;
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--wd-bg-alt);
  overflow-wrap: anywhere;
}

.wd-root[data-contrast='more'] .box {
  border: 1px solid CanvasText;
}

.box p {
  margin: 0;
}

.box p + p {
  margin-top: 6px;
}

.box.bad {
  background: var(--wd-error-bg);
  color: var(--wd-error);
}

.box.warn {
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.facts {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 3px 14px;
  margin: 4px 12px;
}

.facts dt {
  color: var(--wd-muted);
}

.facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.text {
  margin: 0 12px;
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--wd-bg-alt);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.action {
  align-self: flex-start;
  margin: 4px 12px;
}

.stack {
  margin: 0 12px;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

.stack li {
  padding: 2px 0;
}

.frame {
  padding: 0;
  border: 0;
  background: none;
  color: var(--wd-accent);
  cursor: pointer;
  text-align: left;
  text-decoration: underline;
  overflow-wrap: anywhere;
}
</style>
