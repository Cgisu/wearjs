<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { copyText } from './copy'

const props = withDefaults(
  defineProps<{
    /** What is copied, asked for when the button is pressed. */
    text: () => string
    title?: string
    /** What the button copies, for assistive technology when the title is short. */
    label?: string
    disabled?: boolean
  }>(),
  { title: 'Copy', label: undefined, disabled: false },
)

const shown = ref('')
let timer: ReturnType<typeof setTimeout> | undefined

async function copy(): Promise<void> {
  const done = await copyText(props.text())
  shown.value = done ? 'Copied' : 'Not copied'
  clearTimeout(timer)
  timer = setTimeout(() => {
    shown.value = ''
  }, 1600)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <button
    type="button"
    class="wd-btn wd-copy"
    :aria-label="label"
    :disabled="disabled"
    @click="copy"
  >
    <span aria-hidden="true">{{ shown || title }}</span>
    <span class="wd-sr" role="status">{{ shown }}</span>
    <span v-if="!label" class="wd-sr">{{ title }}</span>
  </button>
</template>
