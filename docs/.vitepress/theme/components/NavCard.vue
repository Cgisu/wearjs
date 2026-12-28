<script setup lang="ts">
import { withBase } from 'vitepress'
import AppIcon from './AppIcon.vue'

defineProps<{ to: string; icon: string; title: string }>()
</script>

<template>
  <a class="card" :href="withBase(to)">
    <AppIcon :name="icon" />
    <span
      ><b>{{ title }}</b
      ><slot
    /></span>
    <AppIcon name="arrow-right" />
  </a>
</template>
