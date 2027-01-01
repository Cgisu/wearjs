<script setup lang="ts">
import { defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { useData, useRoute, withBase } from 'vitepress'
import AppIcon from './AppIcon.vue'
import DocPage from './DocPage.vue'
import SideMenu from './SideMenu.vue'
import TopBar from './TopBar.vue'
import { hideTip, installPageBehaviour, markChoices } from '../page-behaviour'
import type { SiteTheme } from '../../site'

// Loaded when the reader searches: it holds the text of the whole guide.
const SearchBox = defineAsyncComponent(() => import('./SearchBox.vue'))

const { frontmatter, page, theme } = useData<SiteTheme>()
const route = useRoute()
const searching = ref(false)
const drawer = ref<HTMLDialogElement>()

function search(): void {
  drawer.value?.close()
  searching.value = true
}

onMounted(() => {
  installPageBehaviour()
  markChoices()
  addEventListener('keydown', event => {
    const typing = event.target instanceof Element && event.target.matches('input, textarea')
    const wanted =
      (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) ||
      (event.key === '/' && !typing)
    if (!wanted) return
    event.preventDefault()
    search()
  })
})
watch(
  () => route.path,
  () => {
    drawer.value?.close()
    hideTip()
    void nextTick(markChoices)
  },
)
</script>

<template>
  <a class="skip" href="#content">Skip to the content</a>
  <TopBar @search="search" @menu="drawer?.showModal()" />
  <main id="content" tabindex="-1">
    <div v-if="page.isNotFound" class="wrap missing">
      <h1>This page does not exist</h1>
      <p>The address may be old or mistyped. The search finds every page of the guide.</p>
      <p class="actions">
        <button type="button" class="go" @click="search"><AppIcon name="search" />Search</button>
        <a class="go second" :href="withBase('/')">Home page</a>
      </p>
    </div>
    <div v-else-if="frontmatter.layout === 'home'" class="wrap"><Content class="home" /></div>
    <DocPage v-else />
  </main>
  <footer>
    <div class="wrap">
      <span>Released under the MIT License.</span>
      <a :href="withBase('/contents')">Contents</a>
      <a :href="`${theme.repository}/blob/main/ROADMAP.md`">Roadmap</a>
      <a :href="`${theme.repository}/blob/main/CHANGELOG.md`">Changelog</a>
      <a :href="`${theme.repository}/blob/main/SECURITY.md`">Security</a>
      <a :href="withBase('/privacy')">Privacy</a>
      <a :href="withBase('/third-party-notices.txt')" target="_self">Notices</a>
    </div>
  </footer>
  <SearchBox v-if="searching" @close="searching = false" />
  <dialog ref="drawer" class="drawer" aria-label="Menu" @click.self="drawer?.close()">
    <div class="drawer-head">
      <span>Menu</span>
      <button type="button" class="ib" aria-label="Close the menu" @click="drawer?.close()">
        <AppIcon name="x" />
      </button>
    </div>
    <SideMenu />
  </dialog>
</template>
