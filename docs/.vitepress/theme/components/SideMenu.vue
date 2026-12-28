<script setup lang="ts">
import { reactive, watch } from 'vue'
import { withBase } from 'vitepress'
import { useMenu } from '../site'
import AppIcon from './AppIcon.vue'

const { link, groups, group } = useMenu()

// The first group and the one of the page are open; the reader's own folds stay.
const open = reactive(new Set<string>([groups.value[0].text]))
watch(group, now => now && open.add(now.text), { immediate: true })
const toggle = (name: string): void => {
  if (!open.delete(name)) open.add(name)
}
</script>

<template>
  <nav class="side" aria-label="Pages">
    <div v-for="{ text, icon, items } in groups" :key="text" class="group">
      <button type="button" :aria-expanded="open.has(text)" @click="toggle(text)">
        <AppIcon :name="icon" />{{ text }}<AppIcon name="chevron-right" />
      </button>
      <ul v-show="open.has(text)">
        <li v-for="item in items" :key="item.link">
          <a :href="withBase(item.link)" :aria-current="item.link === link ? 'page' : undefined">{{
            item.text
          }}</a>
        </li>
      </ul>
    </div>
  </nav>
</template>
