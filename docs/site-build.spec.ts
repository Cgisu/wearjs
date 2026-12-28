/**
 * The documentation site as it is built: VitePress renders every page on the
 * server, so what fails only there fails here. The pages load nothing from
 * another host, every link and anchor between them exists, and the home page
 * shows what the packages do.
 */
import { execFile } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { promisify } from 'util'
import { runTests, validateConfig } from '@wearjs/cli'

const BUILD_MS = 120_000
const ROOT = path.resolve(__dirname, '..')
const EXAMPLE = path.join(__dirname, 'example')

let out: string
const pages = new Map<string, string>()

const filesOf = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory() ? filesOf(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    )

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-site-'))
  // A process of its own, without the test runner's environment.
  const cli = path.join(ROOT, 'node_modules', 'vitepress', 'bin', 'vitepress.js')
  const env = { ...process.env }
  for (const name of ['NODE_ENV', 'VITEST', 'WEAR_SITE_BASE']) delete env[name]
  await promisify(execFile)(process.execPath, [cli, 'build', __dirname, '--outDir', out], { env })
  for (const file of filesOf(out).filter(name => name.endsWith('.html'))) {
    const address = `/${path.relative(out, file).replace(/(^|\/)index\.html$|\.html$/, '$1')}`
    pages.set(address, fs.readFileSync(file, 'utf8'))
  }
}, BUILD_MS)

afterAll(() => fs.rmSync(out, { recursive: true, force: true }))

describe('the built site', () => {
  it('has a page for each Markdown file', () => {
    const sources = ['guide', 'plugins', 'api'].flatMap(folder =>
      fs
        .readdirSync(path.join(__dirname, folder))
        .map(name => `/${folder}/${name.replace(/\.md$/, '')}`),
    )
    expect([...pages.keys()].sort()).toEqual([...sources, '/', '/404', '/contents'].sort())
  })

  it('gives no page the address of a folder, where hosts differ in what they serve', () => {
    const both = filesOf(out)
      .filter(name => name.endsWith('.html') && fs.existsSync(name.replace(/\.html$/, '')))
      .map(name => path.relative(out, name))
    expect(both).toEqual([])
  })

  it('offers the Markdown of each page', () => {
    const without = [...pages].filter(([, html]) => !html.includes('page-source'))
    expect(without.map(([address]) => address).sort()).toEqual(['/', '/404'])
  })

  it('loads nothing from another host', () => {
    for (const [address, html] of pages) {
      const loaded = [
        ...html.matchAll(/<(?:script|img|source|iframe)\b[^>]*\bsrc="([^"]*)"/g),
        ...html.matchAll(/<link\b(?![^>]*rel="canonical")[^>]*\bhref="([^"]*)"/g),
      ].map(match => match[1])
      expect(loaded.length).toBeGreaterThan(0)
      expect(
        loaded.filter(url => !/^(\/(?!\/)|data:)/.test(url)),
        address,
      ).toEqual([])
    }
    for (const file of filesOf(out).filter(name => name.endsWith('.css'))) {
      const urls = [...fs.readFileSync(file, 'utf8').matchAll(/url\(["']?([^)"']+)/g)]
      expect(urls.map(match => match[1]).filter(url => !/^(\/(?!\/)|data:)/.test(url))).toEqual([])
    }
  })

  it('links only to pages and headings that exist', () => {
    const missing: string[] = []
    for (const [address, html] of pages) {
      for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)) {
        if (/^[a-z]+:/.test(href)) continue
        const { pathname, hash } = new URL(href, `http://site${address}`)
        const target = pages.get(pathname)
        const found = target
          ? hash === '' || target.includes(`id="${decodeURIComponent(hash.slice(1))}"`)
          : fs.existsSync(path.join(out, pathname))
        if (!found) missing.push(`${address}: ${href}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('gives each page its own title and description', () => {
    const of = (pattern: RegExp): string[] =>
      [...pages].filter(([address]) => address !== '/404').map(([, html]) => pattern.exec(html)![1])
    const titles = of(/<title>([^<]*)<\/title>/)
    expect(new Set(titles).size).toBe(titles.length)
    const descriptions = of(/<meta name="description" content="([^"]*)"/)
    // The home page and the contents share the one line about the project.
    expect(new Set(descriptions).size).toBe(descriptions.length - 1)
  })

  it('serves the licenses of the code, the fonts and the icons it contains', () => {
    const notices = fs.readFileSync(path.join(out, 'third-party-notices.txt'), 'utf8')
    for (const name of ['vue', 'vitepress', 'minisearch', '@fontsource-variable/geist', 'lucide']) {
      expect(notices).toContain(name)
    }
    expect(notices).toContain('SIL OPEN FONT LICENSE')
    expect(notices).toContain('ISC License')
  })
})

describe('the example of the home page', () => {
  it('passes its scenario, and the page shows what wear test prints', () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-example-'))
    try {
      fs.mkdirSync(path.join(project, 'app'))
      for (const name of ['app.ts', 'app.scenario.ts']) {
        fs.copyFileSync(path.join(EXAMPLE, name), path.join(project, 'app', name))
      }
      fs.copyFileSync(
        path.join(EXAMPLE, 'wear.config.json'),
        path.join(project, 'wear.config.json'),
      )
      fs.mkdirSync(path.join(project, 'node_modules', '@wearjs'), { recursive: true })
      for (const name of ['core', 'ui', 'testing']) {
        fs.symlinkSync(
          path.join(ROOT, 'packages', name),
          path.join(project, 'node_modules', '@wearjs', name),
        )
      }
      const run = runTests(project)
      expect(run.exitCode, run.lines.join('\n')).toBe(0)
      const home = fs.readFileSync(path.join(__dirname, 'index.md'), 'utf8')
      expect(home).toContain(['```text', ...run.lines, '```'].join('\n'))
    } finally {
      fs.rmSync(project, { recursive: true, force: true })
    }
  })

  it('has settings that the CLI accepts', () => {
    const text = fs.readFileSync(path.join(EXAMPLE, 'wear.config.json'), 'utf8')
    expect(() => validateConfig(JSON.parse(text))).not.toThrow()
  })
})
