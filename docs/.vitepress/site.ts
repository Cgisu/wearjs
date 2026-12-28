/**
 * What the documentation site derives from the repository: the menu from the
 * contents page and the files under `docs/`, and the links that leave `docs/`
 * as GitHub URLs. The config and the test of the site both import this file,
 * so it holds no VitePress import.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const DOCS = fileURLToPath(new URL('..', import.meta.url))
const ROOT = path.dirname(DOCS)

export interface MenuItem {
  text: string
  link: string
  /** What the page covers, from the contents table; the page's description. */
  about?: string
}

export interface MenuGroup {
  text: string
  /** A file of `theme/icons/`. */
  icon: string
  items: MenuItem[]
}

/** What the theme gets from the configuration. */
export interface SiteTheme {
  repository: string
  menu: MenuGroup[]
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

const GROUP_ICONS: Record<string, string> = {
  Start: 'play',
  Build: 'layers',
  Plugins: 'plug',
  Tools: 'terminal',
  Ship: 'package',
}

/** A cell of the contents table as plain text. */
const plain = (cell: string): string =>
  cell
    .replace(/\\\|/g, '|')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
    .trim()

/**
 * The guide's groups as `docs/README.md` has them: a second-level heading
 * whose section holds a table of pages. A page that no table lists goes into
 * a last group, so that a new page appears before the contents name it.
 */
export function guideMenu(docs: string = DOCS): MenuGroup[] {
  const groups: MenuGroup[] = []
  let heading = ''
  for (const line of fs.readFileSync(path.join(docs, 'README.md'), 'utf8').split('\n')) {
    heading = /^## (.+)$/.exec(line)?.[1].trim() ?? heading
    const row = /^\|\s*\[([^\]]+)\]\(((?:guide|plugins)\/[^)#]+)\.md\)\s*\|(.*)\|\s*$/.exec(line)
    if (!row) continue
    if (groups.at(-1)?.text !== heading) {
      groups.push({ text: heading, icon: GROUP_ICONS[heading] ?? 'file-text', items: [] })
    }
    groups.at(-1)?.items.push({ text: row[1], link: `/${row[2]}`, about: plain(row[3]) })
  }
  const known = new Set(groups.flatMap(group => group.items.map(item => item.link)))
  const unlisted = ['guide', 'plugins'].flatMap(folder =>
    markdownFiles(path.join(docs, folder))
      .map(name => name.replace(/\.md$/, ''))
      .filter(name => !known.has(`/${folder}/${name}`))
      .map(name => ({
        text: titleOf(path.join(docs, folder, `${name}.md`), name),
        link: `/${folder}/${name}`,
      })),
  )
  return unlisted.length > 0
    ? [...groups, { text: 'More', icon: 'file-text', items: unlisted }]
    : groups
}

/** The packages first, in this order, then the plugins by name. */
const PACKAGE_ORDER = ['core', 'ui', 'wearx', 'testing']

/** The generated pages of `docs/api/`, listed from the files, without the scope of their names. */
export function apiMenu(docs: string = DOCS): MenuGroup {
  const names = markdownFiles(path.join(docs, 'api')).map(name => name.replace(/\.md$/, ''))
  const rank = (name: string): number => {
    const at = PACKAGE_ORDER.indexOf(name)
    return at !== -1 ? at : PACKAGE_ORDER.length + (name.startsWith('plugin-') ? 1 : 0)
  }
  return {
    text: 'Reference',
    icon: 'book-open',
    items: names
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .map(name => {
        const title = titleOf(path.join(docs, 'api', `${name}.md`), name)
        return {
          text: title.replace(/^@wearjs\//, ''),
          link: `/api/${name}`,
          about: `What ${title} exports: each signature with its comment.`,
        }
      }),
  }
}

/** The side menu, the same on every page. */
export const menu = (docs: string = DOCS): MenuGroup[] => [...guideMenu(docs), apiMenu(docs)]

/**
 * A link that leaves `docs/` as the repository's GitHub URL (blob for a
 * file, tree for a folder), a link to `docs/README.md` as the page it is on
 * the site, or undefined for any other link. `from` is the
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
  // The index of the guide, which the site has at /contents (`rewrites`).
  if (inRepository === 'docs/README.md') {
    return `${path.posix.relative(path.posix.dirname(from), 'contents.md')}${suffix}`
  }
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
