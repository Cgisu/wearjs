<script setup lang="ts">
import { withBase } from 'vitepress'
import { PLUGINS } from '../../plugins'
import AppIcon from './AppIcon.vue'
</script>

<template>
  <ul class="plugins">
    <li v-for="{ name, icon, slug } in PLUGINS" :key="slug">
      <a :href="withBase(`/api/plugin-${slug}`)"><AppIcon :name="icon" />{{ name }}</a>
    </li>
  </ul>
</template>
