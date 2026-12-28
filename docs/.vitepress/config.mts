import * as fs from 'node:fs'
import * as path from 'node:path'
import { defineConfigWithTheme, type HeadConfig } from 'vitepress'
import { sources } from '../../scripts/workspace-sources.mts'
import { codeTheme, DARK, LIGHT } from './code-theme'
import { codeBoxes, headingAddress, tablesAndQuotes } from './markdown'
import { noticesText } from './notices'
import { menu, repositoryLinks, repositoryUrl, type SiteTheme } from './site'

const repository = repositoryUrl()
const SITE = 'https://wearjs.dev'
const DESCRIPTION = 'A JavaScript runtime for smartwatch apps.'

// The site is served at a domain root by default; WEAR_SITE_BASE sets a
// path such as /wearjs/.
const base = (): string => {
  const value = process.env.WEAR_SITE_BASE?.trim() || '/'
  return `/${value.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/')
}

const groups = menu()
const about = new Map(groups.flatMap(group => group.items.map(item => [item.link, item.about])))

// The reader's package manager and watch are known before the first paint, so
// that a page does not change after it appeared.
const CHOICES = `for(const [k,d] of [['pm','npm'],['watch','watchos']]){let v;try{v=localStorage.getItem('wear-'+k)}catch{}document.documentElement.dataset[k]=v||d}`

// The modules of what a page loads, for the notices.
const loaded = new Set<string>()

export default defineConfigWithTheme<SiteTheme>({
  title: 'wear.js',
  description: DESCRIPTION,
  lang: 'en-US',
  base: base(),
  cleanUrls: true,
  lastUpdated: false,
  // `scroll-padding-top` of the theme, for a page opened at a section.
  scrollOffset: 88,
  appearance: 'dark',
  // docs/README.md is the guide's index on GitHub and the page at /contents;
  // docs/index.md is the home page. The target stays in docs/, because the
  // links of a rewritten page resolve from its target.
  rewrites: { 'README.md': 'contents.md' },
  srcExclude: ['.vitepress/**'],
  sitemap: { hostname: SITE },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base()}icon.svg` }],
    ['script', {}, CHOICES],
  ],
  transformPageData(page) {
    const link = `/${page.relativePath.replace(/\.md$/, '')}`
    const description = about.get(link)
    return description ? { description } : undefined
  },
  transformHead({ assets, pageData }) {
    const page = pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')
    const font = assets.find(asset => /geist-latin-wght-normal/.test(asset))
    const head: HeadConfig[] = [['link', { rel: 'canonical', href: `${SITE}/${page}` }]]
    if (font) {
      const preload = { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '' }
      head.push(['link', { ...preload, href: font }])
    }
    return head
  },
  markdown: {
    headers: { level: [2, 3] },
    typographer: true,
    anchor: { slugify: headingAddress },
    theme: { light: codeTheme('light', LIGHT), dark: codeTheme('dark', DARK) },
    config: md => {
      md.use(repositoryLinks, repository)
      md.use(codeBoxes)
      md.use(tablesAndQuotes)
    },
  },
  // The home page runs its example with the packages' sources.
  vite: {
    resolve: { alias: sources },
    plugins: [
      {
        name: 'wearjs-notices',
        generateBundle(_, bundle) {
          for (const file of Object.values(bundle)) {
            if (file.type === 'chunk') Object.keys(file.modules).forEach(id => loaded.add(id))
          }
        },
      },
    ],
  },
  buildEnd({ outDir }) {
    fs.writeFileSync(path.join(outDir, 'third-party-notices.txt'), noticesText(loaded))
  },
  themeConfig: { repository, menu: groups },
})
