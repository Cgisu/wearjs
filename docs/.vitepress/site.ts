/**
 * What the documentation site derives from the repository: the sidebar from
 * the files under `docs/`, and the links that leave `docs/` as GitHub URLs.
 * The config and the test of the site both import this file, so it holds no
 * VitePress import.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const DOCS = fileURLToPath(new URL('..', import.meta.url))
const ROOT = path.dirname(DOCS)

export interface SidebarItem {
  text: string
  link: string
}

export interface SidebarGroup {
  text: string
  items: SidebarItem[]
}

/** The `repository` field of the root package.json as a browsable URL. */
export function repositoryUrl(root: string = ROOT): string {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    repository?: string | { url?: string }
  }
  const field =
    typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url
  if (!field) throw new Error('package.json has no "repository" field')
  return field
    .replace(/^git\+/, '')
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/\.git$/, '')
}

const markdownFiles = (dir: string): string[] =>
  fs
    .readdirSync(dir)
    .filter(name => name.endsWith('.md'))
    .sort()

/** The title of a page: the text of its first level-one heading. */
const titleOf = (file: string, fallback: string): string => {
  const match = /^# (.+)$/m.exec(fs.readFileSync(file, 'utf8'))
  return match ? match[1].trim() : fallback
}

/**
 * The guide pages in the order `docs/README.md` lists them (the first link of
 * each table row), then any page it does not list, so that a new page appears
 * before the index names it.
 */
export function guideSidebar(docs: string = DOCS): SidebarGroup[] {
  const index = fs.readFileSync(path.join(docs, 'README.md'), 'utf8')
  const listed: SidebarItem[] = []
  for (const row of index.split('\n')) {
    const match = /^\|\s*\[([^\]]+)\]\(guide\/([^)#]+)\.md\)/.exec(row)
    if (match) listed.push({ text: match[1], link: `/guide/${match[2]}` })
  }
  const known = new Set(listed.map(item => item.link))
  const unlisted = markdownFiles(path.join(docs, 'guide'))
    .map(name => name.replace(/\.md$/, ''))
    .filter(name => name !== 'index' && !known.has(`/guide/${name}`))
    .map(name => ({
      text: titleOf(path.join(docs, 'guide', `${name}.md`), name),
      link: `/guide/${name}`,
    }))
  return [
    { text: 'Guide', items: [{ text: 'Contents', link: '/contents' }, ...listed, ...unlisted] },
  ]
}

/** The packages first, in this order, then the plugins by name. */
const PACKAGE_ORDER = ['core', 'ui', 'wearx', 'testing']

/** The generated pages of `docs/api/`, listed from the files. */
export function apiSidebar(docs: string = DOCS): SidebarGroup[] {
  const names = markdownFiles(path.join(docs, 'api')).map(name => name.replace(/\.md$/, ''))
  const item = (name: string): SidebarItem => ({
    text: titleOf(path.join(docs, 'api', `${name}.md`), name),
    link: `/api/${name}`,
  })
  const rank = (name: string): number => {
    const at = PACKAGE_ORDER.indexOf(name)
    return at === -1 ? PACKAGE_ORDER.length : at
  }
  const packages = names
    .filter(name => !name.startsWith('plugin-'))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const plugins = names.filter(name => name.startsWith('plugin-'))
  return [
    { text: 'Packages', items: packages.map(item) },
    { text: 'Plugins', items: plugins.map(item) },
  ]
}

export function sidebar(docs: string = DOCS): Record<string, SidebarGroup[]> {
  const guide = guideSidebar(docs)
  return { '/guide/': guide, '/contents': guide, '/api/': apiSidebar(docs) }
}

/**
 * A link that leaves `docs/` as the repository's GitHub URL (blob for a
 * file, tree for a folder), or undefined for any other link. `from` is the
 * page that holds the link, relative to `docs/`.
 */
export function repositoryLink(
  href: string,
  from: string,
  repository: string = repositoryUrl(),
  root: string = ROOT,
): string | undefined {
  if (!href.startsWith('.')) return undefined
  const [target, suffix = ''] = href.split(/(?=[#?])/, 2)
  const inRepository = path.posix.join('docs', path.posix.dirname(from), target)
  if (
    inRepository === 'docs' ||
    inRepository.startsWith('docs/') ||
    inRepository.startsWith('..')
  ) {
    return undefined
  }
  const kind =
    fs.existsSync(path.join(root, inRepository)) &&
    fs.statSync(path.join(root, inRepository)).isDirectory()
      ? 'tree'
      : 'blob'
  return `${repository}/${kind}/main/${inRepository.replace(/\/$/, '')}${suffix}`
}

interface Token {
  type: string
  attrs: [string, string][] | null
  children?: Token[] | null
}

interface MarkdownIt {
  core: {
    ruler: { push(name: string, rule: (state: { tokens: Token[]; env: unknown }) => void): void }
  }
}

/** A markdown-it plugin: links that leave `docs/` point at the repository on GitHub. */
export function repositoryLinks(md: MarkdownIt, repository: string = repositoryUrl()): void {
  md.core.ruler.push('wear_repository_links', state => {
    const from = (state.env as { relativePath?: string }).relativePath
    if (!from) return
    for (const block of state.tokens) {
      for (const token of block.children ?? []) {
        if (token.type !== 'link_open') continue
        const attr = token.attrs?.find(([name]) => name === 'href')
        const rewritten = attr && repositoryLink(attr[1], from, repository)
        if (attr && rewritten) attr[1] = rewritten
      }
    }
  })
}
