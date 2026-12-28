<script setup lang="ts">
import { iconBody } from '../icons'

defineProps<{ name: string }>()
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- a file of theme/icons/ -->
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" v-html="iconBody(name)" />
</template>
