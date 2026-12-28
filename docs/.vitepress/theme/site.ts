import { computed } from 'vue'
import { useData } from 'vitepress'
import type { MenuItem, SiteTheme } from '../site'

/** The menu, and where the page on show is in it. */
export function useMenu() {
  const { page, theme } = useData<SiteTheme>()
  const link = computed(() => `/${page.value.relativePath.replace(/\.md$/, '')}`)
  const groups = computed(() => theme.value.menu)
  const group = computed(() =>
    groups.value.find(({ items }) => items.some(item => item.link === link.value)),
  )
  const item = computed(() => group.value?.items.find(each => each.link === link.value))
  const around = computed((): { previous?: MenuItem; next?: MenuItem } => {
    const all = groups.value.flatMap(({ items }) => items)
    const at = all.findIndex(item => item.link === link.value)
    return at === -1 ? {} : { previous: all[at - 1], next: all[at + 1] }
  })
  return { link, groups, group, item, around }
}
