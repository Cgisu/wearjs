<script setup lang="ts">
import { events, type AppEvent } from '../live-app'
import AppIcon from './AppIcon.vue'

const ICONS: Record<AppEvent['kind'], string> = {
  start: 'play',
  tap: 'mouse-pointer-click',
  render: 'layers',
}
</script>

<template>
  <ul class="events">
    <li v-for="event in events" :key="event.id">
      <AppIcon :name="ICONS[event.kind]" /><span>{{ event.kind }}</span
      ><code>{{ event.text }}</code>
    </li>
  </ul>
</template>
