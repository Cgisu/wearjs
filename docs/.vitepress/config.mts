import { defineConfig } from 'vitepress'
import { repositoryLinks, repositoryUrl, sidebar } from './site'

const repository = repositoryUrl()

// The site is served at a domain root by default; WEAR_SITE_BASE sets a
// path such as /wearjs/.
const base = (): string => {
  const value = process.env.WEAR_SITE_BASE?.trim() || '/'
  return `/${value.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/')
}

export default defineConfig({
  title: 'wear.js',
  description: 'A JavaScript runtime for smartwatch apps.',
  lang: 'en-US',
  base: base(),
  cleanUrls: true,
  lastUpdated: false,
  // docs/README.md is the guide's index on GitHub and the page at /contents;
  // docs/index.md is the home page. The target stays in docs/, because the
  // links of a rewritten page resolve from its target.
  rewrites: { 'README.md': 'contents.md' },
  srcExclude: ['.vitepress/**'],
  markdown: {
    config: md => md.use(repositoryLinks, repository),
  },
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/getting-started', activeMatch: '^/guide/(?!tutorial)' },
      { text: 'Tutorial', link: '/guide/tutorial' },
      { text: 'API reference', link: '/api/core', activeMatch: '^/api/' },
      { text: 'Roadmap', link: `${repository}/blob/main/ROADMAP.md` },
      { text: 'Changelog', link: `${repository}/blob/main/CHANGELOG.md` },
    ],
    sidebar: sidebar(),
    socialLinks: [{ icon: 'github', link: repository }],
    search: { provider: 'local' },
    outline: { level: [2, 3] },
    footer: { message: 'Released under the MIT License.' },
  },
})
