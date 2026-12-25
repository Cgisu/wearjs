/**
 * The documentation site's configuration (docs/.vitepress/config.mts): its
 * sidebar lists every page under docs/guide/ and docs/api/, and a link that
 * leaves docs/ becomes a URL of the repository on GitHub.
 */
import * as fs from 'fs'
import * as path from 'path'
import { createMarkdownRenderer } from 'vitepress'
import config from './.vitepress/config.mts'
import { repositoryLink, repositoryUrl } from './.vitepress/site'

// The renderer loads its highlighter first, which takes seconds on a busy machine.
const RENDERER_MS = 60_000

const DOCS = __dirname
const ROOT = path.resolve(DOCS, '..')

interface Group {
  text: string
  items: { text: string; link: string }[]
}

const sidebar = config.themeConfig?.sidebar as Record<string, Group[]>
const linksOf = (key: string): string[] =>
  sidebar[key].flatMap(group => group.items.map(i => i.link))
const pagesOf = (folder: string): string[] =>
  fs
    .readdirSync(path.join(DOCS, folder))
    .filter(name => name.endsWith('.md'))
    .map(name => name.replace(/\.md$/, ''))

describe('the sidebar', () => {
  it('lists every page of the guide', () => {
    const links = linksOf('/guide/')
    for (const page of pagesOf('guide')) expect(links).toContain(`/guide/${page}`)
  })

  it('lists the guide in the order of docs/README.md', () => {
    const index = fs.readFileSync(path.join(DOCS, 'README.md'), 'utf8')
    const ordered = [...index.matchAll(/^\|\s*\[[^\]]+\]\(guide\/([^)#]+)\.md\)/gm)].map(
      match => `/guide/${match[1]}`,
    )
    expect(ordered.length).toBe(pagesOf('guide').length)
    expect(linksOf('/guide/').filter(link => link.startsWith('/guide/'))).toEqual(ordered)
  })

  it('lists every generated page of the API reference', () => {
    const links = linksOf('/api/')
    for (const page of pagesOf('api')) expect(links).toContain(`/api/${page}`)
    expect(new Set(links).size).toBe(links.length)
  })

  it('shows the guide on its contents page', () => {
    expect(sidebar['/contents']).toEqual(sidebar['/guide/'])
    expect(config.rewrites).toEqual({ 'README.md': 'contents.md' })
  })

  it('links only to pages that exist', () => {
    const exists = (link: string): boolean =>
      link === '/contents'
        ? fs.existsSync(path.join(DOCS, 'README.md'))
        : fs.existsSync(path.join(DOCS, `${link}.md`))
    for (const key of Object.keys(sidebar)) {
      for (const link of linksOf(key)) expect(exists(link), link).toBe(true)
    }
  })
})

describe('links that leave docs/', () => {
  const repository = repositoryUrl()

  it('reads the repository from the root package.json', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    expect(repository).toBe(manifest.repository.url.replace(/^git\+/, '').replace(/\.git$/, ''))
    expect(repository).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+$/)
  })

  it('turns a link to a file into a blob URL', () => {
    expect(repositoryLink('../ROADMAP.md', 'README.md', repository)).toBe(
      `${repository}/blob/main/ROADMAP.md`,
    )
    expect(
      repositoryLink('../../examples/workouts/README.md', 'guide/tutorial.md', repository),
    ).toBe(`${repository}/blob/main/examples/workouts/README.md`)
    expect(repositoryLink('../packages/ui/README.md#render-tree-reference', 'README.md')).toBe(
      `${repository}/blob/main/packages/ui/README.md#render-tree-reference`,
    )
  })

  it('turns a link to a folder into a tree URL', () => {
    expect(repositoryLink('../../examples/workouts/', 'guide/tutorial.md', repository)).toBe(
      `${repository}/tree/main/examples/workouts`,
    )
    expect(repositoryLink('../packages/core', 'README.md', repository)).toBe(
      `${repository}/tree/main/packages/core`,
    )
  })

  it('leaves links inside docs/ and other links alone', () => {
    for (const [href, from] of [
      ['guide/tutorial.md', 'README.md'],
      ['../README.md', 'guide/tutorial.md'],
      ['../assets/screenshots/tempo-run.png', 'guide/tutorial.md'],
      ['#section', 'README.md'],
      ['https://example.com/a', 'README.md'],
    ]) {
      expect(repositoryLink(href, from, repository), href).toBeUndefined()
    }
  })

  it(
    'is applied by the markdown renderer of the site',
    async () => {
      const md = await createMarkdownRenderer(DOCS, config.markdown, '/')
      const html = md.render(
        '[roadmap](../ROADMAP.md) [core](../packages/core) [tutorial](guide/tutorial.md)',
        { relativePath: 'README.md', path: 'README.md' },
      )
      expect(html).toContain(`href="${repository}/blob/main/ROADMAP.md"`)
      expect(html).toContain(`href="${repository}/tree/main/packages/core"`)
      expect(html).toContain('href="./guide/tutorial.html"')
    },
    RENDERER_MS,
  )

  it(
    'leaves no link of the guide pointing outside docs/ unrewritten',
    async () => {
      const md = await createMarkdownRenderer(DOCS, config.markdown, '/')
      for (const folder of ['', 'guide', 'api']) {
        for (const name of fs.readdirSync(path.join(DOCS, folder))) {
          if (!name.endsWith('.md')) continue
          const relativePath = path.posix.join(folder, name)
          const html = md.render(fs.readFileSync(path.join(DOCS, relativePath), 'utf8'), {
            relativePath,
            path: relativePath,
          })
          const outside = [...html.matchAll(/href="(\.\.?\/[^"]*)"/g)]
            .map(match => match[1])
            .filter(href => {
              const target = path.posix.join('docs', path.posix.dirname(relativePath), href)
              return !target.startsWith('docs/')
            })
          expect(outside, relativePath).toEqual([])
        }
      }
    },
    RENDERER_MS,
  )
})
