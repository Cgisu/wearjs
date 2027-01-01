<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { copyFrom } from '../page-behaviour'
import type { SiteTheme } from '../../site'
import { useMenu } from '../site'
import AppIcon from './AppIcon.vue'
import PageOutline from './PageOutline.vue'
import SideMenu from './SideMenu.vue'

const { page, theme } = useData<SiteTheme>()
const { group, item, around } = useMenu()

const sources = import.meta.glob<string>(
  ['../../../{README,privacy}.md', '../../../{guide,plugins,api}/*.md'],
  { query: '?raw', import: 'default' },
)
const source = computed(() => sources[`../../../${page.value.filePath}`])
// The reference is generated: its text is the comments in the sources.
const editLink = computed(() =>
  page.value.filePath.startsWith('api/')
    ? undefined
    : `${theme.value.repository}/edit/main/docs/${page.value.filePath}`,
)
</script>

<template>
  <div class="wrap read">
    <SideMenu />
    <article>
      <div class="crumbs">
        <template v-if="group"
          ><span>{{ group.text }}</span
          ><AppIcon name="chevron-right"
        /></template>
        <b>{{ item?.text ?? page.title }}</b>
        <span class="tools">
          <button
            v-if="source"
            type="button"
            class="ib page-source"
            data-tip="Copy the page as Markdown"
            aria-label="Copy the page as Markdown"
            @click="copyFrom($event.currentTarget as Element, source())"
          />
          <a
            v-if="editLink"
            class="ib"
            :href="editLink"
            data-tip="Edit this page"
            aria-label="Edit this page"
            ><AppIcon name="pencil"
          /></a>
        </span>
      </div>
      <Content class="prose" />
      <nav v-if="around.previous || around.next" class="around" aria-label="More pages">
        <a v-if="around.previous" :href="withBase(around.previous.link)" rel="prev">
          <small><AppIcon name="arrow-left" />Previous</small>{{ around.previous.text }}
        </a>
        <a v-if="around.next" class="next" :href="withBase(around.next.link)" rel="next">
          <small>Next<AppIcon name="arrow-right" /></small>{{ around.next.text }}
        </a>
      </nav>
    </article>
    <PageOutline />
  </div>
</template>
