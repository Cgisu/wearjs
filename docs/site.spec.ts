/**
 * The parts of the documentation site (docs/.vitepress/): the menu comes from
 * the contents page and the files, links that leave docs/ lead to the
 * repository, code blocks get their boxes, the search finds what a reader
 * asks for, and the colors can be read. `site-build.spec.ts` checks the site
 * as it is built.
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createMarkdownRenderer, type MarkdownRenderer } from 'vitepress'
import { DARK, LIGHT, type Palette } from './.vitepress/code-theme'
import config from './.vitepress/config.mts'
import { forPnpm, headingAddress, readBlock } from './.vitepress/markdown'
import { PLUGINS } from './.vitepress/plugins'
import { createSearch, entriesOf, markWords, type Entry } from './.vitepress/search'
import { guideMenu, menu, repositoryLink, repositoryUrl } from './.vitepress/site'

// The renderer loads its highlighter first, which takes seconds on a busy machine.
const RENDERER_MS = 60_000

const DOCS = __dirname
const ROOT = path.resolve(DOCS, '..')
const THEME = path.join(DOCS, '.vitepress', 'theme')

const groups = menu()
const links = groups.flatMap(group => group.items.map(item => item.link))
const pagesOf = (folder: string): string[] =>
  fs
    .readdirSync(path.join(DOCS, folder))
    .filter(name => name.endsWith('.md'))
    .map(name => name.replace(/\.md$/, ''))

let md: MarkdownRenderer
/** Every page of the guide and of the reference as the site renders it. */
const rendered = new Map<string, string>()

beforeAll(async () => {
  md = await createMarkdownRenderer(DOCS, config.markdown, '/')
  for (const folder of ['', 'guide', 'plugins', 'api']) {
    for (const name of pagesOf(folder)) {
      const relativePath = path.posix.join(folder, `${name}.md`)
      const source = fs.readFileSync(path.join(DOCS, relativePath), 'utf8')
      rendered.set(relativePath, md.render(source, { relativePath, path: relativePath }))
    }
  }
}, RENDERER_MS)

describe('the menu', () => {
  it('has the groups and the pages of docs/README.md, in its order', () => {
    const index = fs.readFileSync(path.join(DOCS, 'README.md'), 'utf8')
    const listed = [...index.matchAll(/^\|\s*\[[^\]]+\]\(((?:guide|plugins)\/[^)#]+)\.md\)/gm)].map(
      match => `/${match[1]}`,
    )
    expect(links.filter(link => !link.startsWith('/api/'))).toEqual(listed)
    expect(groups.map(group => group.text)).toEqual([
      'Start',
      'Build',
      'Plugins',
      'Tools',
      'Ship',
      'Reference',
    ])
  })

  it('lists every page of the guide and of the reference once', () => {
    for (const page of pagesOf('guide')) expect(links).toContain(`/guide/${page}`)
    for (const page of pagesOf('plugins')) expect(links).toContain(`/plugins/${page}`)
    for (const page of pagesOf('api')) expect(links).toContain(`/api/${page}`)
    expect(new Set(links).size).toBe(links.length)
    for (const link of links) expect(fs.existsSync(path.join(DOCS, `${link}.md`)), link).toBe(true)
  })

  it('has a last group for a page that the contents do not list', () => {
    const docs = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-menu-'))
    try {
      for (const folder of ['guide', 'plugins']) fs.mkdirSync(path.join(docs, folder))
      fs.writeFileSync(path.join(docs, 'guide', 'listed.md'), '# Listed\n')
      fs.writeFileSync(path.join(docs, 'guide', 'new.md'), '# A new page\n')
      fs.writeFileSync(path.join(docs, 'plugins', 'echo.md'), '# Echo\n')
      const row = '| [Listed](guide/listed.md) | What it covers. |'
      fs.writeFileSync(path.join(docs, 'README.md'), `## Start\n\n${row}\n`)
      const found = guideMenu(docs).map(({ text, items }) => [text, items.map(item => item.text)])
      expect(found).toEqual([
        ['Start', ['Listed']],
        ['More', ['A new page', 'Echo']],
      ])
    } finally {
      fs.rmSync(docs, { recursive: true, force: true })
    }
  })

  it('says what each page covers, as plain text', () => {
    for (const { about, link } of groups.flatMap(group => group.items)) {
      expect(about, link).toMatch(/\.$/)
      expect(about, link).not.toMatch(/[`|]|\]\(/)
    }
  })

  it('has an icon for each group and each plugin', () => {
    const icon = (name: string): boolean => fs.existsSync(path.join(THEME, 'icons', `${name}.svg`))
    for (const each of [...groups, ...PLUGINS]) expect(icon(each.icon), each.icon).toBe(true)
  })

  it('names every plugin package on the home page, and each has its page', () => {
    const packages = pagesOf('api').filter(name => name.startsWith('plugin-'))
    expect(PLUGINS.map(({ slug }) => `plugin-${slug}`).sort()).toEqual(packages.sort())
    // In the order of the menu and by the same names, between the overview and
    // the page about writing one.
    const listed = groups.find(({ text }) => text === 'Plugins')?.items.slice(1, -1)
    expect(PLUGINS.map(({ name, slug }) => [name, `/plugins/${slug}`])).toEqual(
      listed?.map(({ text, link }) => [text, link]),
    )
  })
})

describe('code blocks', () => {
  it('leaves out what only the test of the guide reads', () => {
    const { code } = readBlock('js', '// run\nconst a = 1\n// expect: Home\n')
    expect(code).toBe('const a = 1\n')
    expect(readBlock('js', 'a()\n// run later\n').code).toBe('a()\n// run later\n')
  })

  it('names the file', () => {
    expect(readBlock('js file=app/app.js', '').file).toBe('app/app.js')
    expect(readBlock('json wear.config.json fragment', '').file).toBe('wear.config.json')
    expect(readBlock('ts', '').file).toBeUndefined()
  })

  it.each([
    ['npm create wear@next my-app', 'pnpm create wear@next my-app'],
    ['npm create wear@next a -- --yes --no-install', 'pnpm create wear@next a --yes --no-install'],
    ['npm install', 'pnpm install'],
    ['npm install @wearjs/core@next', 'pnpm add @wearjs/core@next'],
    ['npm install --save-dev @wearjs/cli@next', 'pnpm add --save-dev @wearjs/cli@next'],
    ['npm run dev', 'pnpm dev'],
    ['npm test', 'pnpm test'],
    ['npm update', 'pnpm update'],
    ['npx wear run watchos --device', 'pnpm wear run watchos --device'],
    ['npm run build && npx wear push', 'pnpm build && pnpm wear push'],
    ['pnpm install', 'pnpm install'],
    ['keytool -genkey', 'keytool -genkey'],
  ])('%s is %s with pnpm', (npm, pnpm) => {
    expect(forPnpm(npm)).toBe(pnpm)
  })

  it('leaves no npm command of the guide without its pnpm form', () => {
    for (const [page, html] of rendered) {
      for (const [block] of html.matchAll(/<div data-for="pnpm">[\s\S]*?<\/div>\s*<\/div>/g)) {
        expect(block.replace(/<[^>]+>/g, ''), page).not.toMatch(/(^|\s)(npm|npx) /m)
      }
    }
  })

  it('gives every block one copy button, and none of the renderer', () => {
    for (const [page, html] of rendered) {
      const boxes = html.match(/<div class="box/g)?.length ?? 0
      expect(html.match(/data-copy /g)?.length ?? 0, page).toBe(boxes)
      // Indented code has a box as well: none is drawn without the highlighter.
      expect(html, page).not.toContain('<pre><code>')
      expect(html, page).not.toContain('Copy Code')
      expect(html, page).not.toContain('<span class="lang">')
    }
  })
})

it.each([
  ["A reload that keeps the app's place", 'a-reload-that-keeps-the-apps-place'],
  ['MAX_TITLE_LENGTH', 'max_title_length'],
  ['`wear dev` (`--target`)', 'wear-dev---target'],
])('the heading %s has the address it has on GitHub', (title, address) => {
  expect(headingAddress(title)).toBe(address)
})

describe('the search', () => {
  let search: ReturnType<typeof createSearch>
  let entries: Entry[]
  beforeAll(() => {
    entries = [...rendered]
      .filter(([page]) => page !== 'index.md')
      .flatMap(([page, html]) => entriesOf(`/${page.replace(/\.md$/, '')}`, html))
    search = createSearch(entries)
  })
  const first = (query: string): string => search(query)[0]?.url ?? 'nothing'

  it('has an entry for each section, with its address', () => {
    expect(entries).toContainEqual(
      expect.objectContaining({
        title: 'Network policy',
        page: 'Configuration',
        kind: 'Guide',
        url: '/guide/configuration#network-policy',
      }),
    )
    expect(entries.every(entry => entry.title !== '' && !/<|&\w+;/.test(entry.title))).toBe(true)
  })

  it.each([
    ['getting started', '/guide/getting-started'],
    ['testing', '/guide/testing'],
    ['network policy', '/guide/configuration#network-policy'],
    ['WProgressRing', '/api/ui#wprogressring'],
    ['troublshooting', '/guide/troubleshooting'],
  ])('finds %s', (query, url) => {
    expect(first(query)).toBe(url)
  })

  it.each([
    ['vibrate', /haptic/i],
    ['gps', /location/i],
    ['keychain', /secure/i],
  ])('knows another word: %s', (query, found) => {
    expect(search(query)[0]).toMatchObject({ text: expect.stringMatching(found) })
  })

  it('finds the fix for a pasted message with the names of a project in it', () => {
    for (const [message, section] of [
      [
        'appId "com.my-company.app" is not a valid Android application id (hyphens are not allowed)',
        'the-app-id-is-not-a-valid-android-id',
      ],
      [
        'wear.config.json is missing required field "appName"',
        'a-required-key-is-missing-or-has-the-wrong-shape',
      ],
    ]) {
      const fix = search(message).find(hit => hit.kind === 'Fixes')
      expect(fix?.url).toBe(`/guide/troubleshooting#${section}`)
    }
  })

  it('marks the matched words where a word starts, and no single letters', () => {
    const marked = markWords('The app id is not a valid Android id', ['a', 'id', 'valid'])
      .filter(piece => piece.marked)
      .map(piece => piece.text)
    expect(marked).toEqual(['id', 'valid', 'id'])
  })

  it('answers nothing with nothing', () => {
    expect(search('zzxxqq')).toEqual([])
    expect(search('  ')).toEqual([])
  })
})

describe('the colors', () => {
  const css = fs.readFileSync(path.join(THEME, 'style.css'), 'utf8')
  const tokens = (selector: string): Record<string, string> => {
    const body = new RegExp(`^${selector} \\{([^}]*)\\}`, 'm').exec(css)![1]
    return Object.fromEntries(
      [...body.matchAll(/--([\w-]+): (#[\da-f]{6});/g)].map(match => [match[1], match[2]]),
    )
  }
  const light = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map(at => {
      const part = parseInt(hex.slice(at, at + 2), 16) / 255
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: string, b: string): number => {
    const [high, low] = [light(a), light(b)].sort((x, y) => y - x)
    return (high + 0.05) / (low + 0.05)
  }
  /** The least contrast of text that WCAG 2 asks for at level AA. */
  const AA = 4.5

  it.each([
    [':root', LIGHT],
    ['\\.dark', DARK],
  ] as [string, Palette][])('%s: text can be read on every ground', (selector, palette) => {
    const { bg, panel, hover, ink, soft, accent, 'on-accent': onAccent } = tokens(selector)
    const { ground, ...colors } = palette
    expect(ground).toBe(panel)
    for (const on of [bg, panel, hover]) {
      for (const text of [ink, soft])
        expect(contrast(text, on), `${text} on ${on}`).toBeGreaterThan(AA)
    }
    for (const on of [bg, panel]) {
      expect(contrast(accent, on), `${accent} on ${on}`).toBeGreaterThan(AA)
      for (const text of Object.values(colors)) {
        expect(contrast(text, on), `${text} on ${on}`).toBeGreaterThan(AA)
      }
    }
    expect(contrast(onAccent, accent)).toBeGreaterThan(AA)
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

  it('leads to the index of the guide under its name on the site', () => {
    expect(repositoryLink('../README.md#references', 'guide/tutorial.md', repository)).toBe(
      '../contents.md#references',
    )
  })

  it('leaves links inside docs/ and other links alone', () => {
    for (const [href, from] of [
      ['guide/tutorial.md', 'README.md'],
      ['../assets/screenshots/tempo-run.png', 'guide/tutorial.md'],
      ['#section', 'README.md'],
      ['https://example.com/a', 'README.md'],
    ]) {
      expect(repositoryLink(href, from, repository), href).toBeUndefined()
    }
  })

  it('is applied by the markdown renderer of the site', async () => {
    const html = md.render(
      '[roadmap](../ROADMAP.md) [core](../packages/core) [tutorial](guide/tutorial.md)',
      { relativePath: 'README.md', path: 'README.md' },
    )
    expect(html).toContain(`href="${repository}/blob/main/ROADMAP.md"`)
    expect(html).toContain(`href="${repository}/tree/main/packages/core"`)
    expect(html).toContain('href="./guide/tutorial.html"')
  })

  it('leaves no link of a page pointing outside docs/ unrewritten', () => {
    for (const [relativePath, html] of rendered) {
      const outside = [...html.matchAll(/href="(\.\.?\/[^"]*)"/g)]
        .map(match => match[1])
        .filter(href => {
          const target = path.posix.join('docs', path.posix.dirname(relativePath), href)
          return !target.startsWith('docs/')
        })
      expect(outside, relativePath).toEqual([])
    }
  })
})
