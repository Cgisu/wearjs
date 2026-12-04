<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import {
  bridgeEventNames,
  bridgePlugins,
  callStatus,
  createPresetRunner,
  createPresetUsage,
  emitEventCommand,
  emptyState,
  filterCalls,
  formatTime,
  formatValue,
  isSlowPending,
  pendingAge,
  presetGroups,
  SENSOR_PRESETS,
} from '../model'
import type { BridgeCall, BridgeNativeEvent, PresetChange, PresetRun, SensorPreset } from '../model'
import {
  answerCommand,
  answerEffect,
  answerMethods,
  clearAnswerCommand,
  describeAnswer,
  failureChoices,
} from '../model/answers'
import type { PluginAnswerRule } from '@wearjs/core/devtools'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'
import ValueTree from './ValueTree.vue'

const { snapshot, session, send, thresholds } = useDevtools()
const ids = useId()

const bridge = computed(() => snapshot.value.bridge)
const plugins = computed(() => bridgePlugins(bridge.value.calls, bridge.value.events))
const picked = shallowRef<ReadonlySet<string>>(new Set())
const text = ref('')
const calls = computed(() =>
  filterCalls(bridge.value.calls, { plugins: picked.value, text: text.value }),
)
const events = computed(() => [...bridge.value.events].reverse())
const selectedId = ref<string | null>(null)
const selected = computed(() =>
  selectedId.value === null
    ? undefined
    : bridge.value.calls.find(call => call.id === selectedId.value),
)

const latestAt = computed(() => snapshot.value.latestAt)
const slow = (call: BridgeCall): boolean =>
  isSlowPending(call, latestAt.value, thresholds.slowPendingMs)

function togglePlugin(name: string): void {
  const next = new Set(picked.value)
  if (!next.delete(name)) {
    next.add(name)
  }
  picked.value = next
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const duration = (call: BridgeCall): string =>
  call.pending
    ? ''
    : call.durationMs === undefined
      ? '–'
      : call.durationMs >= 1000
        ? seconds(call.durationMs)
        : `${Math.round(call.durationMs * 10) / 10} ms`

// Emit form.
const plugin = ref('')
const eventName = ref('')
const dataText = ref('')
const problem = ref('')
const sent = ref('')
// The form sits under "Custom event", collapsed until it is wanted.
const customOpen = ref(false)
const onCustomToggle = (event: Event): void => {
  customOpen.value = (event.target as HTMLDetailsElement).open
}
const eventNames = computed(() => bridgeEventNames(bridge.value.events, plugin.value.trim()))

function emitEvent(): void {
  const result = emitEventCommand(plugin.value, eventName.value, dataText.value)
  if (!result.ok) {
    problem.value = result.message
    return
  }
  problem.value = ''
  send(result.value)
  sent.value = `Sent ${result.value.plugin}.${result.value.event}. It appears in the native events when the app reports it.`
}

// Fill the form, open it and move focus to its data, so a keyboard user lands there.
const dataField = ref<HTMLTextAreaElement | null>(null)
function fillForm(pluginName: string, name: string, data: unknown): void {
  plugin.value = pluginName
  eventName.value = name
  dataText.value = data === undefined ? '' : JSON.stringify(data)
  problem.value = ''
  sent.value = ''
  customOpen.value = true
  void nextTick(() => {
    dataField.value?.focus()
    dataField.value?.scrollIntoView?.({ block: 'nearest' })
  })
}

function reuse(event: BridgeNativeEvent): void {
  fillForm(event.plugin, event.event, event.data)
}

// Sensor presets: ready-made events and timed sequences, one sequence per plugin.
const runs = shallowRef<ReadonlyMap<string, PresetRun>>(new Map())
const announcement = ref('')
const describeChange = (change: PresetChange): string => {
  const name = change.preset.name
  switch (change.kind) {
    case 'sent':
      return `Sent ${name}.`
    case 'started':
      return `${name} started: ${change.preset.count} events.`
    case 'finished':
      return `${name} finished.`
    case 'stopped':
      return `${name} stopped after ${change.sent} of ${change.preset.count}.`
    default:
      // Progress is shown, not announced every second.
      return announcement.value
  }
}
const runner = createPresetRunner({
  send: command => send(command),
  onChange: (next, change) => {
    runs.value = next
    announcement.value = describeChange(change)
  },
})
onBeforeUnmount(() => runner.stopAll())

const usage = createPresetUsage()
const presetGroupsShown = computed(() => {
  const hello = snapshot.value.connection.hello
  return presetGroups(SENSOR_PRESETS, {
    ...usage.observe(bridge.value.calls),
    capabilities: hello?.capabilities,
    platform: hello?.platform,
  })
})
const runOf = (preset: SensorPreset): PresetRun | undefined => {
  const run = runs.value.get(preset.plugin)
  return run?.presetId === preset.id ? run : undefined
}
const isSequence = (preset: SensorPreset): boolean => preset.count > 1

function editPreset(preset: SensorPreset): void {
  const first = preset.eventAt(0, Date.now())
  fillForm(preset.plugin, first.event, first.data)
}

// Answers to plugin calls: the app reports its failure tables and the answers
// it holds when asked, and again after each change.
const answers = computed(() => snapshot.value.answers)
const requestFailures = (): void => send({ type: 'requestFailures' })
onMounted(requestFailures)
// A hello means a new run of the app, or a snapshot: ask again.
watch(() => snapshot.value.connection.hello?.at, requestFailures)

const answerPlugin = ref('')
const answerMethod = ref('')
const answerChoice = ref('')
const answerParams = ref<Record<string, string>>({})
const answerRepeat = ref(false)
const answerProblem = ref('')
const answerPlugins = computed(() => answers.value.plugins)
const answerMethodNames = computed(() =>
  answerMethods(answers.value, bridge.value.calls, answerPlugin.value),
)
const choices = computed(() =>
  answerPlugin.value === ''
    ? []
    : failureChoices(answers.value, answerPlugin.value, answerMethod.value),
)
const chosen = computed(() => choices.value.find(choice => choice.value === answerChoice.value))
// A choice the list no longer offers falls back to the first one.
watch(
  choices,
  list => {
    if (!list.some(choice => choice.value === answerChoice.value)) {
      answerChoice.value = list[0]?.value ?? ''
    }
  },
  { immediate: true },
)
watch(
  answerPlugins,
  list => {
    if (answerPlugin.value === '' && list.length > 0) answerPlugin.value = list[0]
  },
  { immediate: true },
)
watch(answerPlugin, () => {
  answerMethod.value = ''
  answerParams.value = {}
  answerProblem.value = ''
})
const chosenMessage = computed(() =>
  chosen.value === undefined
    ? undefined
    : chosen.value.message === undefined
      ? 'The call resolves with the data the shells send when the user denies every permission asked for.'
      : chosen.value.message.replace(/\{method\}/g, answerMethod.value.trim() || '{method}'),
)

// What the app said about the last change: a refusal, the answer a call
// used, or else what it holds now. Every report of the answers replaces the
// line, so a refusal does not stay after a change the app took.
const answerStatus = ref('')
watch(
  () => snapshot.value.answers,
  (next, previous) => {
    if (next === previous) return
    if (next.refused !== undefined) {
      answerStatus.value = `Refused by the app: ${next.refused}`
    } else if (next.used !== undefined && next.used !== previous?.used) {
      answerStatus.value = `${next.used.plugin}.${next.used.method} was answered with ${answerEffect(next.used.code)}.`
    } else if (next.active !== previous?.active) {
      answerStatus.value =
        next.active.length === 0
          ? 'No answers are set.'
          : `${next.active.length} answer${next.active.length === 1 ? '' : 's'} set.`
    }
  },
)

function setAnswer(): void {
  const result = answerCommand(answers.value, {
    plugin: answerPlugin.value,
    method: answerMethod.value,
    choice: answerChoice.value,
    params: answerParams.value,
    repeat: answerRepeat.value,
  })
  if (!result.ok) {
    answerProblem.value = result.message
    return
  }
  answerProblem.value = ''
  send(result.value)
}

const clearAnswer = (rule?: PluginAnswerRule): void => send(clearAnswerCommand(rule))
</script>

<template>
  <div class="bridge">
    <section class="col calls-col" aria-label="Plugin calls">
      <div class="toolbar">
        <div class="chips" role="group" aria-label="Plugin filter">
          <button
            v-for="name in plugins"
            :key="name"
            type="button"
            class="wd-chip"
            :aria-pressed="picked.has(name)"
            @click="togglePlugin(name)"
          >
            {{ name }}
          </button>
        </div>
        <input
          v-model="text"
          class="wd-input search"
          type="search"
          placeholder="Filter calls"
          aria-label="Filter calls by text"
        />
        <button type="button" class="wd-btn" @click="session.clear('bridge')">Clear</button>
      </div>

      <EmptyState v-if="bridge.calls.length === 0" :state="emptyState('bridge', snapshot)" />
      <p v-else-if="calls.length === 0" class="wd-empty">No calls match the filter.</p>
      <table v-else class="calls">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Call</th>
            <th scope="col">Status</th>
            <th scope="col" class="num">Duration</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="call in calls"
            :key="call.id + ':' + call.at"
            :class="{ selected: call.id === selectedId, [`s-${callStatus(call)}`]: true }"
          >
            <td class="wd-mono wd-muted time">{{ formatTime(call.at) }}</td>
            <td class="name">
              <button
                type="button"
                class="pick wd-mono"
                :aria-pressed="call.id === selectedId"
                @click="selectedId = call.id === selectedId ? null : call.id"
              >
                {{ call.plugin }}.{{ call.method }}
              </button>
            </td>
            <td>
              <span
                class="wd-pill"
                :class="{
                  'wd-pill-ok': callStatus(call) === 'ok',
                  'wd-pill-bad': callStatus(call) === 'error',
                  'wd-pill-warn': callStatus(call) === 'pending' && slow(call),
                }"
              >
                {{ callStatus(call) }}
              </span>
              <span v-if="call.code" class="wd-mono code">{{ call.code }}</span>
              <span
                v-if="call.simulated"
                class="wd-pill answered"
                title="The developer tools answered this call; it did not reach the shell or the development fallback."
                >answered</span
              >
              <span
                v-else-if="call.fallback"
                class="wd-pill answered"
                title="The plugin's development fallback answered this call, in the browser preview."
                >fallback</span
              >
              <span
                v-if="slow(call)"
                class="slow"
                :title="`No response after ${seconds(pendingAge(call, latestAt))}; the threshold is ${seconds(thresholds.slowPendingMs)}`"
              >
                slow, {{ seconds(pendingAge(call, latestAt)) }}
              </span>
            </td>
            <td class="num wd-mono">{{ duration(call) }}</td>
          </tr>
        </tbody>
      </table>

      <div v-if="selected" class="detail" aria-label="Selected call">
        <h3 class="wd-heading">{{ selected.plugin }}.{{ selected.method }}</h3>
        <h4 class="sub">Arguments</h4>
        <ValueTree
          v-if="selected.args !== undefined"
          :key="selected.id + 'args'"
          :value="selected.args"
          :initial-depth="2"
          label="Arguments"
        />
        <p v-else class="wd-note">No arguments.</p>
        <template v-if="selected.error !== undefined">
          <h4 class="sub">Error</h4>
          <p class="wd-mono error-text">
            <template v-if="selected.code">{{ selected.code }}: </template>{{ selected.error }}
          </p>
          <p v-if="selected.simulated" class="wd-note">
            Answered by the developer tools: the call did not reach the shell or the development
            fallback.
          </p>
        </template>
        <p v-if="selected.fallback" class="wd-note">
          Answered by the plugin's development fallback, in the browser preview.
        </p>
        <template v-else-if="!selected.pending">
          <h4 class="sub">Result</h4>
          <ValueTree
            v-if="selected.result !== undefined"
            :key="selected.id + 'result'"
            :value="selected.result"
            :initial-depth="2"
            label="Result"
          />
          <p v-else class="wd-note">No result.</p>
        </template>
        <p v-else class="wd-note">
          Waiting for a response<template v-if="slow(selected)"
            >; none for {{ seconds(pendingAge(selected, latestAt)) }}</template
          >.
        </p>
      </div>
    </section>

    <section class="col events-col" aria-label="Native events">
      <section class="presets" :aria-labelledby="`${ids}-presets`">
        <h3 :id="`${ids}-presets`" class="wd-heading">Simulate sensors</h3>
        <p class="wd-note">Send ready-made plugin events. Each one shows under Native events.</p>
        <p class="wd-note preset-status" role="status">{{ announcement }}</p>
        <div class="preset-groups" tabindex="0" :aria-labelledby="`${ids}-presets`">
          <section
            v-for="group in presetGroupsShown"
            :key="group.plugin"
            class="preset-group"
            :class="`is-${group.status}`"
            :aria-labelledby="`${ids}-preset-${group.plugin}`"
          >
            <h4 :id="`${ids}-preset-${group.plugin}`" class="preset-plugin">
              <span class="wd-mono">{{ group.plugin }}</span>
              <span
                v-if="group.mark"
                class="wd-pill"
                :class="{ 'wd-pill-warn': group.status === 'off' }"
                >{{ group.mark }}</span
              >
            </h4>
            <p v-if="group.note" class="wd-note preset-note">{{ group.note }}</p>
            <ul class="preset-list">
              <li v-for="preset in group.presets" :key="preset.id" class="preset">
                <div class="preset-text">
                  <span class="preset-name">{{ preset.name }}</span>
                  <span class="wd-muted preset-summary">{{ preset.summary }}</span>
                </div>
                <div class="preset-actions">
                  <template v-if="runOf(preset)">
                    <progress
                      class="preset-progress"
                      :max="runOf(preset)?.total"
                      :value="runOf(preset)?.sent"
                      :aria-label="`${preset.name} progress`"
                    ></progress>
                    <span class="wd-mono preset-count"
                      >Sample {{ runOf(preset)?.sent }} of {{ runOf(preset)?.total }}</span
                    >
                    <button
                      type="button"
                      class="wd-btn"
                      :aria-label="`Stop ${preset.name}`"
                      @click="runner.stop(preset.plugin)"
                    >
                      Stop
                    </button>
                  </template>
                  <button
                    v-else
                    type="button"
                    class="wd-btn"
                    :aria-label="`${isSequence(preset) ? 'Run' : 'Send'} ${preset.name}`"
                    @click="runner.start(preset)"
                  >
                    {{ isSequence(preset) ? 'Run' : 'Send' }}
                  </button>
                  <button
                    type="button"
                    class="wd-btn"
                    :aria-label="`Edit ${preset.name} as a custom event`"
                    @click="editPreset(preset)"
                  >
                    Edit
                  </button>
                </div>
              </li>
            </ul>
          </section>
        </div>
      </section>

      <section class="answers" :aria-labelledby="`${ids}-answers`">
        <h3 :id="`${ids}-answers`" class="wd-heading">Answer calls</h3>
        <p class="wd-note">
          A call of the method gets the answer chosen here, the next call or every call until
          cleared: a failure of the plugin or of the shell, or every permission denied for a
          permission request. It does not reach the shell on a watch, or the development fallback in
          the preview.
        </p>
        <p v-if="!answers.reported" class="wd-note">
          The app has not reported its plugins yet. A development build of this wear.js version
          reports them when it runs.
        </p>
        <ul v-if="answers.active.length > 0" class="answer-list" aria-label="Answers set">
          <li v-for="rule in answers.active" :key="rule.plugin + '.' + rule.method">
            <span class="wd-mono answer-text">{{ describeAnswer(rule) }}</span>
            <button
              type="button"
              class="wd-btn"
              :aria-label="`Clear the answer of ${rule.plugin}.${rule.method}`"
              @click="clearAnswer(rule)"
            >
              Clear
            </button>
          </li>
        </ul>
        <p class="wd-note answer-status" role="status">{{ answerStatus }}</p>
        <form
          v-if="answers.reported && answerPlugins.length > 0"
          class="form answer-form"
          novalidate
          @submit.prevent="setAnswer"
        >
          <label class="field">
            <span>Plugin</span>
            <select v-model="answerPlugin" class="wd-input wd-mono" aria-label="Plugin to answer">
              <option v-for="name in answerPlugins" :key="name" :value="name">{{ name }}</option>
            </select>
          </label>
          <label class="field">
            <span>Method</span>
            <input
              v-model="answerMethod"
              class="wd-input wd-mono"
              type="text"
              :list="`${ids}-answer-methods`"
              autocomplete="off"
              spellcheck="false"
              placeholder="readHeartRate"
              aria-label="Method to answer"
            />
          </label>
          <datalist :id="`${ids}-answer-methods`">
            <option v-for="name in answerMethodNames" :key="name" :value="name"></option>
          </datalist>
          <label class="field data-field">
            <span>Answer</span>
            <select v-model="answerChoice" class="wd-input wd-mono" aria-label="Answer of the call">
              <option v-for="choice in choices" :key="choice.value" :value="choice.value">
                {{ choice.label }}
              </option>
            </select>
          </label>
          <p v-if="chosenMessage" class="wd-mono wd-muted data-field answer-message">
            {{ chosenMessage }}
          </p>
          <label v-for="name in chosen?.params ?? []" :key="name" class="field data-field">
            <span class="wd-mono">{{ '{' + name + '}' }}</span>
            <input
              v-model="answerParams[name]"
              class="wd-input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :aria-label="`Value for ${name}`"
            />
          </label>
          <fieldset class="data-field answer-repeat">
            <legend class="wd-muted">Calls</legend>
            <label><input v-model="answerRepeat" type="radio" :value="false" /> Next call</label>
            <label
              ><input v-model="answerRepeat" type="radio" :value="true" /> Every call until
              cleared</label
            >
          </fieldset>
          <p v-if="answerProblem" class="wd-form-problem data-field" role="alert">
            {{ answerProblem }}
          </p>
          <div class="actions data-field">
            <button type="submit" class="wd-btn wd-btn-primary">Set answer</button>
            <button
              v-if="answers.active.length > 0"
              type="button"
              class="wd-btn"
              @click="clearAnswer()"
            >
              Clear all
            </button>
          </div>
        </form>
      </section>

      <h3 class="wd-heading">Native events</h3>
      <p v-if="events.length === 0" class="wd-empty">
        Native events appear here: sensor samples and phone messages that plugins report.
      </p>
      <ul v-else class="events">
        <li v-for="event in events" :key="event.id">
          <details>
            <summary>
              <span class="wd-mono wd-muted time">{{ formatTime(event.at) }}</span>
              <span class="wd-mono">{{ event.plugin }}</span>
              <span class="wd-mono ev">{{ event.event }}</span>
              <span class="wd-mono wd-muted data">{{ formatValue(event.data, 60) }}</span>
            </summary>
            <ValueTree
              v-if="event.data !== undefined"
              :value="event.data"
              :initial-depth="2"
              :label="`Data of ${event.plugin} ${event.event}`"
            />
            <p v-else class="wd-note">No data.</p>
            <button type="button" class="wd-btn reuse" @click="reuse(event)">
              Use in the form
            </button>
          </details>
        </li>
      </ul>

      <details class="custom" :open="customOpen" @toggle="onCustomToggle">
        <summary class="wd-heading">Custom event</summary>
        <form class="form" novalidate @submit.prevent="emitEvent">
          <label class="field">
            <span>Plugin</span>
            <input
              v-model="plugin"
              class="wd-input wd-mono"
              type="text"
              :list="`${ids}-plugins`"
              autocomplete="off"
              spellcheck="false"
              placeholder="Health"
            />
          </label>
          <label class="field">
            <span>Event</span>
            <input
              v-model="eventName"
              class="wd-input wd-mono"
              type="text"
              :list="`${ids}-events`"
              autocomplete="off"
              spellcheck="false"
              placeholder="sample"
            />
          </label>
          <datalist :id="`${ids}-plugins`">
            <option v-for="name in plugins" :key="name" :value="name"></option>
          </datalist>
          <datalist :id="`${ids}-events`">
            <option v-for="name in eventNames" :key="name" :value="name"></option>
          </datalist>
          <label class="field data-field">
            <span>Data (JSON, optional)</span>
            <textarea
              ref="dataField"
              v-model="dataText"
              class="wd-input wd-mono"
              rows="2"
              spellcheck="false"
              placeholder='{"metric": "heartRate", "value": 71, "timestamp": 0}'
              :aria-invalid="problem !== ''"
            ></textarea>
          </label>
          <p v-if="problem" class="wd-form-problem data-field" role="alert">{{ problem }}</p>
          <div class="actions data-field">
            <button type="submit" class="wd-btn wd-btn-primary">Emit event</button>
            <span v-if="sent" class="wd-muted" role="status">{{ sent }}</span>
          </div>
        </form>
      </details>
    </section>
  </div>
</template>

<style scoped>
.bridge {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto;
  min-height: 0;
  overflow: auto;
}

@container (min-width: 720px) {
  .bridge {
    grid-template-columns: minmax(0, 3fr) minmax(280px, 2fr);
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;
  }

  .col {
    overflow: auto;
  }

  .events-col {
    border-top: 0;
    border-left: 1px solid var(--wd-border);
  }
}

.col {
  min-width: 0;
  min-height: 0;
}

.events-col {
  border-top: 1px solid var(--wd-border);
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

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.search {
  flex: 1 1 120px;
  min-width: 0;
}

.calls {
  width: 100%;
  border-collapse: collapse;
}

.calls th {
  padding: 3px 10px;
  border-bottom: 1px solid var(--wd-border);
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
  text-align: left;
}

.calls td {
  padding: 2px 10px;
  border-bottom: 1px solid var(--wd-border);
  vertical-align: baseline;
}

.calls tr.selected td {
  background: var(--wd-accent-bg);
}

.calls tr.s-error td {
  background: var(--wd-error-bg);
}

.calls tr.s-error.selected td {
  background: var(--wd-accent-bg);
}

.num {
  text-align: right;
  white-space: nowrap;
}

.time {
  font-size: 11px;
  white-space: nowrap;
}

.name {
  overflow-wrap: anywhere;
}

.pick {
  padding: 0;
  border: 0;
  background: none;
  color: var(--wd-accent);
  cursor: pointer;
  text-align: left;
}

.pick[aria-pressed='true'] {
  font-weight: 700;
}

.slow {
  margin-left: 6px;
  color: var(--wd-warn);
  font-size: 11px;
  font-weight: 600;
}

.detail {
  border-top: 1px solid var(--wd-border);
}

.sub {
  margin: 0;
  padding: 6px 10px 0;
  color: var(--wd-muted);
  font-size: 11px;
  font-weight: 600;
}

.error-text {
  margin: 0;
  padding: 2px 10px 8px;
  color: var(--wd-error);
  overflow-wrap: anywhere;
}

.events {
  margin: 0;
  padding: 0;
  list-style: none;
}

.events details {
  border-bottom: 1px solid var(--wd-border);
}

.events summary {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 3px 10px;
  cursor: pointer;
}

.ev {
  color: var(--wd-accent);
}

.data {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reuse {
  margin: 2px 10px 6px;
  font-size: 11px;
}

.form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 10px 12px;
}

.field {
  display: grid;
  gap: 2px;
  min-width: 0;
  color: var(--wd-muted);
}

.field .wd-input {
  width: 100%;
  min-width: 0;
  color: var(--wd-fg);
  resize: vertical;
}

.data-field {
  grid-column: 1 / -1;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
.presets {
  border-bottom: 1px solid var(--wd-border);
}

.preset-status:empty {
  display: none;
}

.preset-status {
  color: var(--wd-fg);
}

/* The list scrolls on its own, so a running preset and its events show together. */
.preset-groups {
  max-height: 232px;
  overflow: auto;
  border-top: 1px solid var(--wd-border);
}

.preset-plugin {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin: 0;
  padding: 6px 10px 2px;
  font-size: 12px;
  font-weight: 600;
}

.preset-note {
  padding-top: 0;
}

.preset-list {
  margin: 0;
  padding: 0 0 4px;
  list-style: none;
}

.preset {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  padding: 3px 10px;
}

.preset-text {
  display: grid;
  flex: 1 1 160px;
  min-width: 0;
}

.preset-summary {
  font-size: 11px;
}

.preset-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.preset-progress {
  width: 72px;
  accent-color: var(--wd-accent);
}

.preset-count {
  font-size: 11px;
  white-space: nowrap;
}

.custom > summary {
  cursor: pointer;
}

.code {
  margin-left: 6px;
  color: var(--wd-error);
  font-size: 11px;
}

.answered {
  margin-left: 6px;
}

.answers {
  border-bottom: 1px solid var(--wd-border);
}

.answer-list {
  margin: 0;
  padding: 0 10px 4px;
  list-style: none;
}

.answer-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  padding: 2px 0;
}

.answer-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.answer-status:empty {
  display: none;
}

.answer-status {
  color: var(--wd-fg);
}

.answer-message {
  margin: 0;
  font-size: 11px;
  overflow-wrap: anywhere;
}

.answer-repeat {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0;
  padding: 0;
  border: 0;
}

.answer-repeat legend {
  padding: 0;
}
</style>
