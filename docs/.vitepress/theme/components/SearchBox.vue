<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter, withBase } from 'vitepress'
import { data } from '../../search.data.mts'
import { createSearch, markWords, type Hit, type Kind } from '../../search'
import AppIcon from './AppIcon.vue'

const emit = defineEmits<{ close: [] }>()
const router = useRouter()

const box = ref<HTMLDialogElement>()
const list = ref<HTMLElement>()
const query = ref('')
const at = ref(0)

const KINDS: { kind: Kind; title: string; icon: string }[] = [
  { kind: 'Guide', title: 'Guide', icon: 'file-text' },
  { kind: 'Fixes', title: 'Fixes', icon: 'wrench' },
  { kind: 'Reference', title: 'Reference', icon: 'braces' },
]
const FIRST = ['/guide/getting-started', '/guide/tutorial', '/guide/screens', '/guide/plugins']

const search = createSearch(data)
const start: Hit[] = data
  .filter(({ url }) => FIRST.includes(url))
  .map(entry => ({ ...entry, words: [] }))
const asked = computed(() => query.value.trim() !== '')
const hits = computed(() => (asked.value ? search(query.value) : start))
/** The groups in the order of their best result, each with its place in the whole list. */
const groups = computed(() => {
  let index = 0
  return KINDS.map(group => ({ ...group, hits: hits.value.filter(hit => hit.kind === group.kind) }))
    .filter(group => group.hits.length > 0)
    .sort((a, b) => hits.value.indexOf(a.hits[0]) - hits.value.indexOf(b.hits[0]))
    .map(group => ({ ...group, hits: group.hits.map(hit => ({ ...hit, index: index++ })) }))
})
const ordered = computed(() => groups.value.flatMap(group => group.hits))

watch(query, () => {
  at.value = 0
  list.value?.scrollTo(0, 0)
})

function visit(hit?: Hit): void {
  if (!hit) return
  box.value?.close()
  void router.go(withBase(hit.url))
}

function onKey(event: KeyboardEvent): void {
  const { length } = ordered.value
  if (event.key === 'Enter') {
    event.preventDefault()
    visit(ordered.value[at.value])
  } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && length > 0) {
    event.preventDefault()
    at.value = (at.value + (event.key === 'ArrowDown' ? 1 : length - 1)) % length
    void nextTick(() => list.value?.querySelector('.at')?.scrollIntoView({ block: 'nearest' }))
  }
}

onMounted(() => box.value?.showModal())
</script>

<template>
  <dialog
    ref="box"
    class="search"
    aria-label="Search the docs"
    @close="emit('close')"
    @click.self="box?.close()"
  >
    <div class="ask">
      <AppIcon name="search" />
      <input
        v-model="query"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="search-hits"
        :aria-activedescendant="ordered.length > 0 ? `hit-${at}` : undefined"
        aria-label="Search, or paste an error message"
        placeholder="Search, or paste an error message"
        autocomplete="off"
        spellcheck="false"
        autofocus
        @keydown="onKey"
      />
      <button
        type="button"
        class="ib"
        data-tip="Close"
        aria-label="Close the search"
        @click="box?.close()"
      >
        <AppIcon name="x" />
      </button>
    </div>
    <div id="search-hits" ref="list" class="hits" role="listbox" aria-label="Results">
      <div v-for="group in groups" :key="group.kind" role="group" :aria-label="group.title">
        <h4>{{ asked ? group.title : 'Start here' }}</h4>
        <a
          v-for="hit in group.hits"
          :id="`hit-${hit.index}`"
          :key="hit.url"
          :href="withBase(hit.url)"
          role="option"
          tabindex="-1"
          :aria-selected="hit.index === at"
          :class="{ at: hit.index === at }"
          @pointermove="at = hit.index"
          @click.prevent="visit(hit)"
        >
          <AppIcon :name="group.icon" />
          <span>
            <template v-for="(piece, index) in markWords(hit.title, hit.words)" :key="index"
              ><mark v-if="piece.marked">{{ piece.text }}</mark
              ><template v-else>{{ piece.text }}</template></template
            >
            <small>{{ hit.page || hit.text }}</small>
          </span>
          <AppIcon name="corner-down-left" />
        </a>
      </div>
      <div v-if="ordered.length === 0" class="none">
        <AppIcon name="search" />
        <b>Nothing found for “{{ query.slice(0, 60) }}”</b>
        Try fewer words, or paste the message as it was printed.
      </div>
    </div>
    <div class="keys">
      <kbd><AppIcon name="arrow-up" /></kbd><kbd><AppIcon name="arrow-down" /></kbd
      ><span>Move</span> <kbd><AppIcon name="corner-down-left" /></kbd><span>Open</span>
      <kbd>esc</kbd><span>Close</span>
      <output>{{
        asked ? `${ordered.length} ${ordered.length === 1 ? 'result' : 'results'}` : ''
      }}</output>
    </div>
  </dialog>
</template>
