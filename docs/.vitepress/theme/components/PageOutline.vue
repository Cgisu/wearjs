<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import AppIcon from './AppIcon.vue'

const { page } = useData()
const sections = computed(() => page.value.headers)
const slugs = computed(() =>
  sections.value.flatMap(section => [section.slug, ...section.children.map(({ slug }) => slug)]),
)

// Where a heading counts as reached: below the top bar.
const REACHED_PX = 140
const at = ref('')
const nav = ref<HTMLElement>()

function follow(): void {
  let reached = slugs.value[0] ?? ''
  for (const slug of slugs.value) {
    const heading = document.getElementById(slug)
    if (heading && heading.getBoundingClientRect().top < REACHED_PX) reached = slug
  }
  const { scrollHeight } = document.documentElement
  if (scrollY > 0 && innerHeight + scrollY >= scrollHeight - 4) reached = slugs.value.at(-1) ?? ''
  if (reached === at.value) return
  at.value = reached
  void nextTick(() => {
    const link = nav.value?.querySelector<HTMLElement>('[aria-current]')
    if (link) nav.value!.scrollTop = link.offsetTop - nav.value!.clientHeight / 2
  })
}

onMounted(() => {
  follow()
  addEventListener('scroll', follow, { passive: true })
})
onUnmounted(() => removeEventListener('scroll', follow))
watch(slugs, () => void nextTick(follow))

const current = (slug: string): 'true' | undefined => (slug === at.value ? 'true' : undefined)
const isIn = (section: { slug: string; children: { slug: string }[] }): boolean =>
  section.slug === at.value || section.children.some(({ slug }) => slug === at.value)
</script>

<template>
  <nav v-if="sections.length > 1" ref="nav" class="outline" aria-label="On this page">
    <b><AppIcon name="text-align-start" />On this page</b>
    <ul>
      <li v-for="section in sections" :key="section.slug">
        <a :href="section.link" :aria-current="current(section.slug)">{{ section.title }}</a>
        <!-- The parts of a section are listed while the reader is in it. -->
        <ul v-if="section.children.length > 0 && isIn(section)">
          <li v-for="part in section.children" :key="part.slug">
            <a :href="part.link" :aria-current="current(part.slug)">{{ part.title }}</a>
          </li>
        </ul>
      </li>
    </ul>
  </nav>
</template>
