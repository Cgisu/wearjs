<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import {
  bridgeEventNames,
  bridgePlugins,
  createPresetRunner,
  createPresetUsage,
  emptyState,
  emitEventCommand,
  formatTime,
  presetGroups,
  SENSOR_PRESETS,
} from '../model'
import type { PresetChange, PresetRun, SensorPreset } from '../model'
import {
  answerCommand,
  answerEffect,
  answerMethods,
  clearAnswerCommand,
  describeAnswer,
  failureChoices,
  latestMethod,
} from '../model/answers'
import type { PluginAnswerRule } from '@wearjs/core/devtools'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'
import { useSimulate } from './simulate'

const { snapshot, send, file } = useDevtools()
const { request } = useSimulate()
const ids = useId()
const bridge = computed(() => snapshot.value.bridge)

// Answers to plugin calls: the app reports its failure tables and the answers
// it holds when asked, and again after each change.
const answers = computed(() => snapshot.value.answers)
const requestFailures = (): void => send({ type: 'requestFailures' })
onMounted(requestFailures)
// A hello means a new run of the app, or a snapshot: ask again.
watch(() => snapshot.value.connection.hello?.at, requestFailures)

/** The entry of the method list that asks for a name. */
const OTHER = '*'
const plugin = ref('')
const method = ref('')
const otherMethod = ref('')
const choice = ref('')
const params = ref<Record<string, string>>({})
const repeat = ref(false)
const problem = ref('')
const plugins = computed(() => answers.value.plugins)
const methods = computed(() => answerMethods(answers.value, bridge.value.calls, plugin.value))
const methodName = computed(() => (method.value === OTHER ? otherMethod.value : method.value))
const choices = computed(() =>
  plugin.value === '' ? [] : failureChoices(answers.value, plugin.value, methodName.value),
)
const chosen = computed(() => choices.value.find(item => item.value === choice.value))
const chosenMessage = computed(() =>
  chosen.value === undefined
    ? undefined
    : chosen.value.message === undefined
      ? 'The call succeeds, with the data a watch sends when the user denies every permission.'
      : chosen.value.message.replace(/\{method\}/g, methodName.value.trim() || '{method}'),
)

// The method the app called last, or the first one known; with none known the
// name is typed, so the form can be used before the app made a call.
const firstMethod = (): string =>
  latestMethod(bridge.value.calls, plugin.value) ?? methods.value[0] ?? OTHER
watch(
  plugins,
  list => {
    if (!list.includes(plugin.value)) plugin.value = list[0] ?? ''
  },
  { immediate: true },
)
watch(
  plugin,
  () => {
    method.value = firstMethod()
    otherMethod.value = ''
    params.value = {}
    problem.value = ''
  },
  { immediate: true },
)
watch(methods, () => {
  if (method.value === OTHER && otherMethod.value === '') method.value = firstMethod()
})
watch([method, otherMethod], () => {
  problem.value = ''
})
// A choice the list no longer offers falls back to the first one.
watch(
  choices,
  list => {
    if (!list.some(item => item.value === choice.value)) choice.value = list[0]?.value ?? ''
  },
  { immediate: true },
)

function setAnswer(): void {
  const result = answerCommand(answers.value, {
    plugin: plugin.value,
    method: methodName.value,
    choice: choice.value,
    params: params.value,
    repeat: repeat.value,
  })
  if (!result.ok) {
    problem.value = result.message
    return
  }
  problem.value = ''
  send(result.value)
}
const clearAnswer = (rule?: PluginAnswerRule): void => send(clearAnswerCommand(rule))

// What the app said last: why it refused a change, or which call got an answer.
const answerStatus = computed(() => {
  const { refused, used } = answers.value
  if (refused !== undefined) {
    return `The app refused the change: ${refused}`
  }
  return used === undefined
    ? ''
    : `${used.plugin}.${used.method} got ${answerEffect(used.code)} at ${formatTime(used.at)}.`
})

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
const groups = computed(() => {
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
  fillEvent(preset.plugin, first.event, first.data)
}

// The form of a custom event, collapsed until it is wanted.
const eventPlugin = ref('')
const eventName = ref('')
const eventData = ref('')
const eventProblem = ref('')
const eventSent = ref('')
const customOpen = ref(false)
const onCustomToggle = (event: Event): void => {
  customOpen.value = (event.target as HTMLDetailsElement).open
}
const knownPlugins = computed(() => bridgePlugins(bridge.value.calls, bridge.value.events))
const knownEvents = computed(() => bridgeEventNames(bridge.value.events, eventPlugin.value.trim()))

function emitEvent(): void {
  const result = emitEventCommand(eventPlugin.value, eventName.value, eventData.value)
  if (!result.ok) {
    eventProblem.value = result.message
    return
  }
  eventProblem.value = ''
  send(result.value)
  eventSent.value = `Sent ${result.value.plugin}.${result.value.event}. It is under Activity when the app reports it.`
}

// Fill the form, open it and move focus to its data, so a keyboard user lands there.
const dataField = ref<HTMLTextAreaElement | null>(null)
function fillEvent(pluginName: string, name: string, data: unknown): void {
  eventPlugin.value = pluginName
  eventName.value = name
  eventData.value = data === undefined ? '' : JSON.stringify(data)
  eventProblem.value = ''
  eventSent.value = ''
  customOpen.value = true
  void nextTick(() => {
    dataField.value?.focus()
    dataField.value?.scrollIntoView?.({ block: 'nearest' })
  })
}

// Another panel asks for a form with a call or an event filled in.
const answerSection = ref<HTMLElement>()
const answerSelect = ref<HTMLSelectElement>()
watch(
  request,
  next => {
    if (next === null) return
    request.value = null
    if (next.kind === 'event') {
      fillEvent(next.plugin, next.event, next.data)
      return
    }
    if (plugins.value.includes(next.plugin)) plugin.value = next.plugin
    void nextTick(() => {
      if (methods.value.includes(next.method)) {
        method.value = next.method
      } else {
        method.value = OTHER
        otherMethod.value = next.method
      }
      answerSection.value?.scrollIntoView?.({ block: 'nearest' })
      void nextTick(() => answerSelect.value?.focus())
    })
  },
  { immediate: true },
)
</script>

<template>
  <div class="simulate">
    <p v-if="file" class="wd-empty">
      This is a session file: nothing can be sent. Close the file to simulate events in the app.
    </p>
    <EmptyState
      v-else-if="snapshot.connection.status !== 'connected'"
      :state="emptyState('simulate', snapshot)"
    />
    <template v-else>
      <section ref="answerSection" class="part answers" :aria-labelledby="`${ids}-answers`">
        <h3 :id="`${ids}-answers`">Make a plugin call fail</h3>
        <p class="hint">
          Try how the app handles a failure, without causing it on a watch. The call does not reach
          the watch.
        </p>
        <p v-if="!answers.reported" class="hint">
          The app has not reported its plugins yet. A development build of this wear.js version
          reports them when it runs.
        </p>
        <p v-else-if="plugins.length === 0" class="hint">This app uses no plugins.</p>
        <form v-else class="answer-form" novalidate @submit.prevent="setAnswer">
          <div class="sentence">
            <span>When the app calls</span>
            <select v-model="plugin" class="wd-input wd-mono" aria-label="Plugin to answer">
              <option v-for="name in plugins" :key="name" :value="name">{{ name }}</option>
            </select>
            <select v-model="method" class="wd-input wd-mono" aria-label="Method to answer">
              <option v-for="name in methods" :key="name" :value="name">{{ name }}</option>
              <option :value="OTHER">Another method…</option>
            </select>
            <input
              v-if="method === OTHER"
              v-model="otherMethod"
              class="wd-input wd-mono"
              type="text"
              autocomplete="off"
              spellcheck="false"
              placeholder="Name of the method"
              aria-label="Name of the method"
            />
            <span>answer with</span>
            <select
              ref="answerSelect"
              v-model="choice"
              class="wd-input"
              aria-label="Answer of the call"
            >
              <option v-for="item in choices" :key="item.value" :value="item.value">
                {{ item.label }}
              </option>
            </select>
            <select v-model="repeat" class="wd-input" aria-label="How often">
              <option :value="false">the next time</option>
              <option :value="true">every time</option>
            </select>
            <button type="submit" class="wd-btn wd-btn-primary">Set answer</button>
          </div>
          <label v-for="name in chosen?.params ?? []" :key="name" class="param">
            <span class="wd-mono">{{ '{' + name + '}' }}</span>
            <input
              v-model="params[name]"
              class="wd-input"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :aria-label="`Value for ${name}`"
            />
          </label>
          <p v-if="chosenMessage" class="hint answer-message">The app gets: {{ chosenMessage }}</p>
          <p v-if="problem" class="wd-form-problem" role="alert">{{ problem }}</p>
        </form>
        <ul v-if="answers.active.length > 0" class="answer-list" aria-label="Answers set">
          <li v-for="rule in answers.active" :key="rule.plugin + '.' + rule.method">
            <span class="answer-text">{{ describeAnswer(rule) }}</span>
            <button
              type="button"
              class="wd-btn"
              :aria-label="`Remove the answer of ${rule.plugin}.${rule.method}`"
              @click="clearAnswer(rule)"
            >
              Remove
            </button>
          </li>
        </ul>
        <button
          v-if="answers.active.length > 1"
          type="button"
          class="wd-btn remove-all"
          @click="clearAnswer()"
        >
          Remove all
        </button>
        <p class="answer-status" role="status">{{ answerStatus }}</p>
      </section>

      <section class="part presets" :aria-labelledby="`${ids}-presets`">
        <h3 :id="`${ids}-presets`">Send sensor data</h3>
        <p class="hint">The app gets it as if the watch had measured it.</p>
        <p class="preset-status" role="status">{{ announcement }}</p>
        <section
          v-for="group in groups"
          :key="group.plugin"
          class="preset-group"
          :class="`is-${group.status}`"
          :aria-labelledby="`${ids}-preset-${group.plugin}`"
        >
          <h4 :id="`${ids}-preset-${group.plugin}`" class="preset-plugin">
            <span>{{ group.plugin }}</span>
            <span
              v-if="group.mark"
              class="wd-pill"
              :class="{ 'wd-pill-warn': group.status === 'off' }"
              >{{ group.mark }}</span
            >
          </h4>
          <p v-if="group.note" class="hint">{{ group.note }}</p>
          <ul class="preset-list">
            <li v-for="preset in group.presets" :key="preset.id" class="preset">
              <div class="preset-text">
                <span class="preset-name">{{ preset.name }}</span>
                <span class="hint">{{ preset.summary }}</span>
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
                  class="wd-btn wd-btn-quiet"
                  :aria-label="`Edit ${preset.name} as a custom event`"
                  @click="editPreset(preset)"
                >
                  Edit
                </button>
              </div>
            </li>
          </ul>
        </section>
      </section>

      <details class="part custom" :open="customOpen" @toggle="onCustomToggle">
        <summary>Send a custom event</summary>
        <form class="custom-form" novalidate @submit.prevent="emitEvent">
          <label class="field">
            <span>Plugin</span>
            <input
              v-model="eventPlugin"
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
            <option v-for="name in knownPlugins" :key="name" :value="name"></option>
          </datalist>
          <datalist :id="`${ids}-events`">
            <option v-for="name in knownEvents" :key="name" :value="name"></option>
          </datalist>
          <label class="field data-field">
            <span>Data (JSON, optional)</span>
            <textarea
              ref="dataField"
              v-model="eventData"
              class="wd-input wd-mono"
              rows="3"
              spellcheck="false"
              placeholder='{"metric": "heartRate", "value": 71, "timestamp": 0}'
              :aria-invalid="eventProblem !== ''"
            ></textarea>
          </label>
          <p v-if="eventProblem" class="wd-form-problem data-field" role="alert">
            {{ eventProblem }}
          </p>
          <div class="data-field custom-actions">
            <button type="submit" class="wd-btn wd-btn-primary">Send event</button>
            <span v-if="eventSent" class="wd-muted" role="status">{{ eventSent }}</span>
          </div>
        </form>
      </details>
    </template>
  </div>
</template>

<style scoped>
.simulate {
  overflow: auto;
  padding: 0 16px 28px;
}

.part {
  max-width: 760px;
  padding: 18px 0 0;
}

.part > h3,
.custom > summary {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 650;
}

.custom > summary {
  cursor: pointer;
}

.hint {
  margin: 0;
  padding: 0;
  color: var(--wd-muted);
}

.sentence {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  margin: 10px 0 6px;
}

.sentence .wd-input {
  max-width: 100%;
  min-width: 0;
}

.param {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 6px 0;
}

.param .wd-input {
  flex: 1 1 160px;
  min-width: 0;
}

.answer-message {
  overflow-wrap: anywhere;
}

.answer-list {
  display: grid;
  gap: 6px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}

.answer-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--wd-warn-bg);
  color: var(--wd-warn);
}

.wd-root[data-contrast='more'] .answer-list li {
  border: 1px solid CanvasText;
}

.answer-list .wd-btn {
  color: var(--wd-fg);
}

.answer-text {
  flex: 1 1 200px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.remove-all {
  margin-top: 6px;
}

.answer-status,
.preset-status {
  margin: 8px 0 0;
  overflow-wrap: anywhere;
}

.answer-status:empty,
.preset-status:empty {
  display: none;
}

.preset-plugin {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin: 14px 0 0;
  font-size: 13px;
  font-weight: 600;
}

.preset-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.preset {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--wd-border);
}

.preset-text {
  display: grid;
  flex: 1 1 200px;
  min-width: 0;
}

.preset-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.preset-progress {
  width: 80px;
  accent-color: var(--wd-accent);
}

.preset-count {
  white-space: nowrap;
}

.custom-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding-top: 8px;
}

.field {
  display: grid;
  gap: 3px;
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

.custom-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
</style>
