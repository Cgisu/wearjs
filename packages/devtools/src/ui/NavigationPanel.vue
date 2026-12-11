<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import {
  canGoBack,
  emptyState,
  formatTime,
  knownScreenIds,
  navigateCommand,
  navigationLines,
  openRequestCommand,
} from '../model'
import { useDevtools } from './context'
import EmptyState from './EmptyState.vue'
import ValueTree from './ValueTree.vue'

// A session file is read-only: it can neither go back nor navigate.
const { snapshot, send, file } = useDevtools()

const stack = computed(() => snapshot.value.navigation.stack)
const lines = computed(() => navigationLines(snapshot.value.navigation.history).reverse())
const screenIds = computed(() => knownScreenIds(snapshot.value))
const listId = `${useId()}-screens`

const screenId = ref('')
const paramsText = ref('')
const problem = ref('')
const sent = ref('')

const hasParams = (params: unknown): boolean =>
  typeof params === 'object' && params !== null && Object.keys(params).length > 0

function back(): void {
  send({ type: 'back' })
  sent.value = 'Sent back'
}

function navigate(): void {
  const result = navigateCommand(screenId.value, paramsText.value)
  if (!result.ok) {
    problem.value = result.message
    return
  }
  problem.value = ''
  send(result.value)
  sent.value = `Sent navigate to ${result.value.screenId}`
}

// An open request from the developer tools: the app runs it as a request
// while it runs (the screen's open declaration, onOpen, the guard), not as a push.
const openRoute = ref('')
const openParamsText = ref('')
const openDetailText = ref('')
const openProblem = ref('')
const openSent = ref('')

function openRequest(): void {
  const result = openRequestCommand(openRoute.value, openParamsText.value, openDetailText.value)
  if (!result.ok) {
    openProblem.value = result.message
    return
  }
  openProblem.value = ''
  send(result.value)
  openSent.value = `Sent open request for ${result.value.screenId}`
}

// The app answers with a navigation event (or none, for an unknown screen).
watch(
  () => snapshot.value.navigation.history.length,
  () => {
    sent.value = ''
    openSent.value = ''
  },
)
</script>

<template>
  <div class="nav">
    <section class="pane stack-pane" aria-label="Stack">
      <h3 class="wd-heading head">
        <span>Stack ({{ stack.length }})</span>
        <button
          v-if="!file"
          type="button"
          class="wd-btn"
          :disabled="!canGoBack(stack)"
          title="Send back to the app"
          @click="back"
        >
          Back
        </button>
      </h3>
      <EmptyState v-if="stack.length === 0" :state="emptyState('navigation', snapshot)" />
      <ol v-else class="frames">
        <li
          v-for="(frame, index) in stack"
          :key="index"
          class="frame"
          :class="{ top: index === stack.length - 1 }"
          :aria-current="index === stack.length - 1 ? 'location' : undefined"
        >
          <div class="frame-head">
            <span class="wd-muted index">{{ index }}</span>
            <span class="wd-mono id">{{ frame.screenId }}</span>
            <span v-if="index === stack.length - 1" class="wd-pill wd-pill-ok">top</span>
            <span v-if="index === 0" class="wd-pill">root</span>
          </div>
          <ValueTree
            v-if="hasParams(frame.params)"
            :value="frame.params"
            :initial-depth="2"
            :label="`Params of ${frame.screenId}`"
          />
          <p v-else class="wd-note">No params.</p>
        </li>
      </ol>

      <h3 v-if="!file" class="wd-heading">Navigate</h3>
      <form v-if="!file" class="form" novalidate @submit.prevent="navigate">
        <label class="field">
          <span>Screen id</span>
          <input
            v-model="screenId"
            class="wd-input wd-mono"
            type="text"
            :list="listId"
            autocomplete="off"
            spellcheck="false"
            placeholder="details"
            :aria-invalid="problem !== ''"
          />
        </label>
        <datalist :id="listId">
          <option v-for="id in screenIds" :key="id" :value="id"></option>
        </datalist>
        <label class="field">
          <span>Params (JSON object, optional)</span>
          <textarea
            v-model="paramsText"
            class="wd-input wd-mono"
            rows="2"
            spellcheck="false"
            placeholder='{"id": "run"}'
            :aria-invalid="problem !== ''"
          ></textarea>
        </label>
        <p v-if="problem" class="wd-form-problem" role="alert">{{ problem }}</p>
        <div class="actions">
          <button type="submit" class="wd-btn wd-btn-primary">Navigate</button>
          <span v-if="sent" class="wd-muted" role="status">{{ sent }}</span>
        </div>
      </form>

      <h3 v-if="!file" class="wd-heading">Open request</h3>
      <form
        v-if="!file"
        class="form"
        novalidate
        aria-label="Open request"
        @submit.prevent="openRequest"
      >
        <p class="wd-note">
          Sent as a request from outside the app: the screen must declare open, and the app's onOpen
          and the screen's guard run.
        </p>
        <label class="field">
          <span>Route</span>
          <input
            v-model="openRoute"
            class="wd-input wd-mono"
            type="text"
            :list="listId"
            autocomplete="off"
            spellcheck="false"
            placeholder="details"
            :aria-invalid="openProblem !== ''"
          />
        </label>
        <label class="field">
          <span>Params (JSON object, optional)</span>
          <textarea
            v-model="openParamsText"
            class="wd-input wd-mono"
            rows="2"
            spellcheck="false"
            placeholder='{"id": "run"}'
            :aria-invalid="openProblem !== ''"
          ></textarea>
        </label>
        <label class="field">
          <span>Detail (JSON object, optional)</span>
          <textarea
            v-model="openDetailText"
            class="wd-input wd-mono"
            rows="2"
            spellcheck="false"
            placeholder='{"note": "from the inspector"}'
            :aria-invalid="openProblem !== ''"
          ></textarea>
        </label>
        <p v-if="openProblem" class="wd-form-problem" role="alert">{{ openProblem }}</p>
        <div class="actions">
          <button type="submit" class="wd-btn wd-btn-primary">Send open request</button>
          <span v-if="openSent" class="wd-muted" role="status">{{ openSent }}</span>
        </div>
      </form>
    </section>

    <section class="pane history-pane" aria-label="History">
      <h3 class="wd-heading">History</h3>
      <p v-if="lines.length === 0" class="wd-empty">
        Navigation events appear here: push, back, redirect, blocked and snapshot, and what became
        of each open request.
      </p>
      <ol v-else class="history">
        <li
          v-for="line in lines"
          :key="line.id"
          class="event"
          :class="{ blocked: line.open ? line.open.outcome.failed : line.reason.blocked }"
        >
          <span class="wd-mono wd-muted time">{{ formatTime(line.at) }}</span>
          <span
            v-if="line.open"
            class="wd-pill reason"
            :class="{ 'wd-pill-bad': line.open.outcome.failed }"
            :title="line.open.outcome.explanation"
          >
            {{ line.open.outcome.title }}
          </span>
          <span
            v-else
            class="wd-pill reason"
            :class="{ 'wd-pill-bad': line.reason.blocked }"
            :title="line.reason.explanation"
          >
            {{ line.reason.title }}
          </span>
          <span class="wd-mono path">{{ line.path }}</span>
          <span v-if="line.open" class="wd-muted note">{{ line.open.text }}</span>
          <span v-else-if="line.reason.blocked" class="wd-muted note">stayed on this stack</span>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.nav {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto;
  min-height: 0;
  overflow: auto;
}

@container (min-width: 640px) {
  .nav {
    grid-template-columns: minmax(280px, 1fr) minmax(280px, 1fr);
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;
  }

  .pane {
    overflow: auto;
  }

  .history-pane {
    border-top: 0;
    border-left: 1px solid var(--wd-border);
  }
}

.pane {
  min-width: 0;
  min-height: 0;
}

.history-pane {
  border-top: 1px solid var(--wd-border);
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.frames {
  margin: 0;
  padding: 0;
  list-style: none;
}

.frame {
  border-bottom: 1px solid var(--wd-border);
  border-left: 3px solid transparent;
}

.frame.top {
  border-left-color: var(--wd-accent);
  background: var(--wd-bg-alt);
}

.frame-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 10px 0;
}

.index {
  min-width: 12px;
}

.id {
  font-weight: 600;
}

.form {
  display: grid;
  gap: 8px;
  padding: 8px 10px 12px;
}

.field {
  display: grid;
  gap: 2px;
  color: var(--wd-muted);
}

.field .wd-input {
  color: var(--wd-fg);
  width: 100%;
  min-width: 0;
  resize: vertical;
}

.actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.history {
  margin: 0;
  padding: 0;
  list-style: none;
}

.event {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  padding: 3px 10px;
  border-bottom: 1px solid var(--wd-border);
  border-left: 3px solid transparent;
}

.event.blocked {
  border-left-color: var(--wd-error);
  background: var(--wd-error-bg);
}

.time {
  font-size: 11px;
}

.reason {
  min-width: 58px;
  text-align: center;
}

.path {
  min-width: 0;
  overflow-wrap: anywhere;
}

.note {
  font-size: 11px;
}
</style>
