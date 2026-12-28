/**
 * How the site draws the guide's code blocks. The Markdown stays plain, so
 * that it reads well on GitHub: what a block shows is taken from its language
 * and its info string, the same markers the guide's test reads.
 *
 * - `file=<path>` and `wear.config.json` name the file above the code;
 * - a shell block with npm commands gets tabs for npm and pnpm;
 * - `message` blocks wrap, because a message is read and not aligned;
 * - the markers of the test, `// run` and `// expect: …`, are left out.
 */

export interface Block {
  code: string
  /** The file the block shows, or undefined. */
  file?: string
  /** The same commands for pnpm, when they differ. */
  pnpm?: string
  message: boolean
}

const RUN = /^\/\/ run\n/
const EXPECT = /\n\/\/ expect: .*\n?$/

/** One command line for pnpm; a line that has no npm command is returned as it is. */
const pnpmLine = (line: string): string =>
  line
    .replace(/\bnpm create (.*?) -- /, 'pnpm create $1 ')
    .replace(/\bnpm create /, 'pnpm create ')
    .replace(/(?<!p)npm install --save-dev /, 'pnpm add --save-dev ')
    .replace(/(?<!p)npm install (?=\S)/, 'pnpm add ')
    .replace(/(?<!p)npm run /, 'pnpm ')
    .replace(/(?<!p)npm (install|test|update)\b/, 'pnpm $1')
    .replace(/\bnpx /, 'pnpm ')

export const forPnpm = (code: string): string => code.split('\n').map(pnpmLine).join('\n')

export function readBlock(info: string, content: string): Block {
  const [lang = '', ...words] = info.trim().split(/\s+/)
  const code = content.replace(RUN, '').replace(EXPECT, '\n')
  const named = words.find(word => word.startsWith('file='))?.slice('file='.length)
  const file = named ?? (words.includes('wear.config.json') ? 'wear.config.json' : undefined)
  const pnpm = lang === 'sh' ? forPnpm(code) : code
  return {
    code,
    ...(file ? { file } : {}),
    ...(pnpm === code ? {} : { pnpm }),
    message: words.includes('message'),
  }
}

/**
 * The address of a heading by GitHub's rule, so that a link to a section
 * works in the repository and on the site. A repeated heading gets a number
 * from the renderer, as it does there.
 */
export const headingAddress = (title: string): string =>
  title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-')

interface Token {
  info: string
  content: string
}

type Fence = (
  tokens: Token[],
  index: number,
  options: unknown,
  env: unknown,
  self: unknown,
) => string

interface MarkdownIt {
  renderer: { rules: Record<string, unknown> }
  disable(rule: string): unknown
  utils: { escapeHtml(text: string): string }
}

const COPY =
  '<button type="button" class="ib copy" data-copy data-tip="Copy" aria-label="Copy"></button>'
const TABS =
  '<div class="pick" role="group" aria-label="Package manager">' +
  '<button type="button" data-choose="pm:npm" aria-pressed="true">npm</button>' +
  '<button type="button" data-choose="pm:pnpm" aria-pressed="false">pnpm</button></div>'

/** The page has its own copy button and names the file, so the renderer's are left out. */
const bare = (html: string): string =>
  html.replace(/<button[^>]*class="copy"[^>]*><\/button><span class="lang">[^<]*<\/span>/g, '')

/** A markdown-it plugin: each code block in a box, with what `readBlock` found. */
export function codeBoxes(md: MarkdownIt): void {
  const fence = md.renderer.rules.fence as Fence
  const boxed: Fence = (tokens, index, options, env, self) => {
    const block = readBlock(tokens[index].info, tokens[index].content)
    const draw = (content: string): string => {
      const copy = [...tokens]
      copy[index] = Object.assign(Object.create(Object.getPrototypeOf(tokens[index]) as object), {
        ...tokens[index],
        content,
      }) as Token
      return bare(fence(copy, index, options, env, self))
    }
    if (block.pnpm !== undefined) {
      return (
        `<div class="box"><div class="bar">${TABS}${COPY}</div>` +
        `<div data-for="npm">${draw(block.code)}</div>` +
        `<div data-for="pnpm">${draw(block.pnpm)}</div></div>\n`
      )
    }
    const code = draw(block.code)
    if (block.file !== undefined) {
      const name = `<span class="file">${md.utils.escapeHtml(block.file)}</span>`
      return `<div class="box numbered"><div class="bar">${name}${COPY}</div>${code}</div>\n`
    }
    return `<div class="box single${block.message ? ' message' : ''}">${code}${COPY}</div>\n`
  }
  md.renderer.rules.fence = boxed
  // Code that is indented instead of fenced, which names no language.
  md.renderer.rules.code_block = ((tokens, index, ...rest) => {
    tokens[index].info = 'text'
    return boxed(tokens, index, ...rest)
  }) satisfies Fence
}

/**
 * A markdown-it plugin: a table scrolls inside its own box when the page is
 * narrower, and running text has typographic quotes. The other replacements
 * of the typographer stay off: they would turn `--` into a dash.
 */
export function tablesAndQuotes(md: MarkdownIt): void {
  md.renderer.rules.table_open = () => '<div class="table" tabindex="0"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'
  md.disable('replacements')
}
