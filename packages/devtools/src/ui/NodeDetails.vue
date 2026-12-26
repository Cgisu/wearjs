<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { describeOutcome, formatValue, numberCommand } from '../model'
import type { NodeDetails, NodeWarningKind } from '../model'
import { useDevtools } from './context'
import CopyButton from './CopyButton.vue'

const props = defineProps<{ details: NodeDetails }>()

/** The heading of each kind of warning. */
const WARNING_KINDS: Record<NodeWarningKind, string> = {
  platform: 'Platforms',
  accessibility: 'Accessibility',
  structure: 'Layout',
}

const { snapshot, send } = useDevtools()

const nodeText = (): string =>
  JSON.stringify(
    {
      type: props.details.type,
      ...Object.fromEntries(props.details.props.map(prop => [prop.name, prop.value])),
    },
    null,
    2,
  )

const sent = ref<{ handlerId: string; after: number } | null>(null)

const lastActionId = (): number =>
  snapshot.value.actions.reduce((max, action) => Math.max(max, action.id), 0)

// A slider or stepper takes a typed number, an input typed text; the field starts at a suggestion.
const typed = ref(props.details.action?.value ?? '')
const problem = ref('')
watch(
  () => [props.details.path, props.details.action?.value],
  () => {
    typed.value = props.details.action?.value ?? ''
    problem.value = ''
  },
)

function trigger(): void {
  const action = props.details.action
  if (!action) {
    return
  }
  let command = action.command
  if (action.text) {
    command = { ...command, value: typed.value }
  } else if (action.input) {
    const result = numberCommand(action, typed.value)
    if (!result.ok) {
      problem.value = result.message
      return
    }
    problem.value = ''
    command = result.value
  }
  sent.value = { handlerId: action.handlerId, after: lastActionId() }
  send(command)
}

// The app answers a command with an `action` event; the first one for this
// handler after the click is the outcome.
const outcome = computed(() => {
  const pending = sent.value
  return pending
    ? snapshot.value.actions.find(
        action => action.id > pending.after && action.handlerId === pending.handlerId,
      )
    : undefined
})

const actionText = computed(() => {
  const action = props.details.action
  if (!action) {
    return ''
  }
  const value = action.value === undefined ? '' : `, value ${formatValue(action.value)}`
  return `${action.prop} = ${action.handlerId}${value}`
})

const outcomeTone = computed(() =>
  outcome.value?.outcome === 'handled' || outcome.value?.outcome === 'back' ? 'ok' : 'bad',
)
</script>

<template>
  <div class="details">
    <header class="head">
      <div class="title">
        <span class="type wd-mono">{{ details.type }}</span>
        <span class="path wd-mono wd-muted">{{ details.path }}</span>
        <CopyButton class="copy" label="Copy the node as JSON" :text="nodeText" />
      </div>
      <p v-if="details.label" class="label">{{ details.label }}</p>
      <p v-if="details.reference" class="summary">{{ details.reference.summary }}</p>
      <ul
        v-if="details.reference && details.reference.differences.length > 0"
        class="differences"
        aria-label="Differences between the platforms"
      >
        <li v-for="difference in details.reference.differences" :key="difference.platform">
          <strong>{{ difference.title }}:</strong> {{ difference.text }}
        </li>
      </ul>
    </header>

    <section v-if="details.warnings.length > 0" class="block" aria-label="Warnings">
      <h3>Warnings</h3>
      <ul class="warnings">
        <li v-for="(warning, index) in details.warnings" :key="index" class="warning" role="note">
          <span class="glyph" aria-hidden="true">▲</span>
          <span>
            <strong>{{ WARNING_KINDS[warning.kind] }}:</strong>
            {{ warning.message }}
          </span>
        </li>
      </ul>
    </section>

    <section v-if="details.action" class="block" aria-label="Action">
      <h3>Action</h3>
      <div class="action">
        <input
          v-if="details.action.input"
          v-model="typed"
          class="wd-input wd-mono"
          type="text"
          inputmode="decimal"
          aria-label="Number to send"
          @keydown.enter.prevent="trigger"
        />
        <input
          v-else-if="details.action.text"
          v-model="typed"
          class="wd-input"
          type="text"
          aria-label="Text to send"
          @keydown.enter.prevent="trigger"
        />
        <button type="button" class="wd-btn wd-btn-primary" @click="trigger">
          {{ details.action.verb }}
        </button>
        <span class="wd-mono wd-muted">{{ actionText }}</span>
      </div>
      <p v-if="problem" class="outcome bad" role="alert">{{ problem }}</p>
      <p v-if="outcome" class="outcome" :class="outcomeTone" role="status">
        {{ describeOutcome(String(outcome.outcome)) }}
      </p>
      <p v-else-if="sent" class="outcome pending" role="status">Sent, waiting for the app.</p>
    </section>

    <section class="block" aria-label="Props">
      <h3>Props</h3>
      <table v-if="details.props.length > 0" class="props">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Value</th>
            <th scope="col">Type</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="prop in details.props" :key="prop.name">
            <td class="name">
              <span class="wd-mono">{{ prop.name }}</span>
              <span v-if="prop.unknown" class="flag">unknown</span>
              <span v-if="prop.platforms" class="flag"
                >{{ prop.platforms.join(' and ') }} only</span
              >
              <span v-if="prop.doc" class="doc">{{ prop.doc }}</span>
            </td>
            <td class="value wd-mono">{{ formatValue(prop.value) }}</td>
            <td class="kind wd-mono wd-muted">{{ prop.kind ?? '' }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="wd-muted none">No props.</p>
      <p v-if="details.missing.length > 0" class="warning" role="note">
        Missing required: <span class="wd-mono">{{ details.missing.join(', ') }}</span>
      </p>
    </section>

    <section class="block" aria-label="Platform support">
      <h3>Platforms</h3>
      <ul class="support">
        <li v-for="item in details.support" :key="item.platform">
          <span class="mark" :class="item.supported ? 'yes' : 'no'">
            {{ item.supported ? 'Supported' : 'Not supported' }}
          </span>
          {{ item.title }}
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.details {
  padding: 12px 14px 20px;
}

.head p {
  margin: 2px 0;
}

.title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
}

.type {
  color: var(--wd-accent);
  font-size: 14px;
  font-weight: 600;
}

.copy {
  margin-left: auto;
}

.label {
  color: var(--wd-fg);
}

.summary {
  color: var(--wd-muted);
}

.differences {
  margin: 4px 0 0;
  padding-left: 16px;
  color: var(--wd-muted);
}

.warning {
  margin: 6px 0;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.wd-root[data-contrast='more'] .warning {
  border-color: currentColor;
}

.warnings {
  margin: 0;
  padding: 0;
  list-style: none;
}

.warnings .warning {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 4px;
}

.glyph {
  flex: none;
  font-size: 10px;
}

.block {
  margin-top: 18px;
}

h3 {
  margin: 0 0 5px;
  font-size: 13px;
  font-weight: 650;
}

.action {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.outcome {
  margin: 6px 0 0;
  padding: 3px 8px;
  border-radius: 4px;
}

.outcome.ok {
  background: var(--wd-ok-bg);
  color: var(--wd-ok);
}

.outcome.bad {
  background: var(--wd-error-bg);
  color: var(--wd-error);
}

.outcome.pending {
  background: var(--wd-bg-alt);
  color: var(--wd-muted);
}

.props {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.props th {
  padding: 2px 6px 2px 0;
  border-bottom: 1px solid var(--wd-border);
  color: var(--wd-muted);
  font-weight: 500;
  text-align: left;
}

.props td {
  padding: 6px 6px 6px 0;
  border-bottom: 1px solid var(--wd-border);
  vertical-align: top;
  overflow-wrap: anywhere;
}

.props .name {
  width: 38%;
}

.props .kind {
  width: 20%;
}

.doc {
  display: block;
  color: var(--wd-muted);
}

.flag {
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
  font-size: 11px;
}

.none {
  margin: 0;
}

.support {
  margin: 0;
  padding: 0;
  list-style: none;
}

.support li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 1px 0;
}

.mark {
  min-width: 96px;
  font-weight: 600;
}

.mark.yes {
  color: var(--wd-ok);
}

.mark.no {
  color: var(--wd-error);
}
</style>
