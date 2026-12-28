<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import type { SiteTheme } from '../../site'
import { useMenu } from '../site'
import AppIcon from './AppIcon.vue'

const emit = defineEmits<{ search: []; menu: [] }>()

const { isDark, theme } = useData<SiteTheme>()
const { groups, group } = useMenu()

const NAMES: Record<string, string> = { Start: 'Guide', Plugins: 'Plugins', Reference: 'Reference' }
const links = computed(() =>
  groups.value
    .filter(({ text }) => NAMES[text])
    .map(({ text, items }) => ({
      text: NAMES[text],
      link: items[0].link,
      current: text === 'Start' ? isGuide(group.value?.text) : group.value?.text === text,
    })),
)
const isGuide = (name?: string): boolean =>
  name !== undefined && (name === 'Start' || NAMES[name] === undefined)

// The page is rendered without knowing the reader's look or computer.
const ready = ref(false)
const keys = ref('⌘ K')
const scrolled = ref(false)
const lookLabel = computed(() =>
  ready.value && !isDark.value ? 'Use the dark theme' : 'Use the light theme',
)
onMounted(() => {
  ready.value = true
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) keys.value = 'Ctrl K'
  const look = (): void => {
    scrolled.value = scrollY > 8
  }
  look()
  addEventListener('scroll', look, { passive: true })
})
</script>

<template>
  <header class="top" :class="{ scrolled }">
    <div class="wrap">
      <a class="logo" :href="withBase('/')">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <rect x="35" y="3" width="30" height="13" rx="5" />
          <rect x="35" y="84" width="30" height="13" rx="5" />
          <path
            fill-rule="evenodd"
            d="M39 21H61A18 18 0 0 1 79 39V61A18 18 0 0 1 61 79H39A18 18 0 0 1 21 61V39A18 18 0 0 1 39 21ZM50 33A17 17 0 1 0 50 67A17 17 0 1 0 50 33Z"
          />
        </svg>
        wear.js
      </a>
      <nav aria-label="Main">
        <a
          v-for="item in links"
          :key="item.text"
          :href="withBase(item.link)"
          :class="{ current: item.current }"
        >
          {{ item.text }}
        </a>
      </nav>
      <button type="button" class="find" aria-label="Search the docs" @click="emit('search')">
        <AppIcon name="search" /><span>Search</span><kbd>{{ keys }}</kbd>
      </button>
      <button
        type="button"
        class="ib look"
        :data-tip="lookLabel"
        :aria-label="lookLabel"
        @click="isDark = !isDark"
      >
        <AppIcon name="sun" class="sun" /><AppIcon name="moon" class="moon" />
      </button>
      <a
        class="ib"
        :href="theme.repository"
        data-tip="Source on GitHub"
        aria-label="Source on GitHub"
      >
        <AppIcon name="github" />
      </a>
      <button type="button" class="ib burger" aria-label="Open the menu" @click="emit('menu')">
        <AppIcon name="menu" />
      </button>
    </div>
  </header>
</template>
