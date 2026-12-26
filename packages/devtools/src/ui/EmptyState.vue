<script setup lang="ts">
import type { EmptyState } from '../model'
import { useDevtools } from './context'

defineProps<{ state: EmptyState }>()

const { send } = useDevtools()
</script>

<template>
  <div class="wd-empty-state" role="status">
    <p class="wd-empty-title">{{ state.title }}</p>
    <p class="wd-empty-step">
      {{ state.step }}
      <button
        v-if="state.refresh"
        type="button"
        class="wd-btn wd-empty-action"
        @click="send({ type: 'requestSnapshot' })"
      >
        Ask the app
      </button>
    </p>
  </div>
</template>

<style>
.wd-root .wd-empty-state {
  padding: 22px 18px;
}

.wd-root .wd-empty-state p {
  margin: 0;
}

.wd-root .wd-empty-title {
  color: var(--wd-fg);
}

.wd-root .wd-empty-step {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-top: 4px !important;
  color: var(--wd-muted);
}
</style>
