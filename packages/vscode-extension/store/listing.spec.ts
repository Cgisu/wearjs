import * as fs from 'fs'
import * as path from 'path'
import { ICON_SIZE, renderIcon } from '../src/build/icon'
import { drawMark, encodePngRgba } from '../../chrome-extension/src/build/icons'

const packageDir = path.resolve(__dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const listing = fs.readFileSync(path.join(__dirname, 'listing.md'), 'utf8')

/** The first ```text block after the line `heading`. */
const blockAfter = (heading: string): string => {
  const lines = listing.split('\n')
  const start = lines.indexOf(heading)
  expect(start).toBeGreaterThanOrEqual(0)
  const match = /```text\n([\s\S]*?)\n```/.exec(lines.slice(start + 1).join('\n'))
  if (!match) {
    throw new Error(`no text block after ${heading}`)
  }
  return match[1] as string
}

/** The values `categories` allows (code.visualstudio.com/api/references/extension-manifest). */
const CATEGORIES = [
  'Data Science',
  'Debuggers',
  'Education',
  'Extension Packs',
  'Formatters',
  'Keymaps',
  'Language Packs',
  'Linters',
  'Machine Learning',
  'Notebooks',
  'Other',
  'Programming Languages',
  'SCM Providers',
  'Snippets',
  'Testing',
  'Themes',
  'Visualization',
]

describe('Marketplace listing', () => {
  it('carries the listing values in package.json', () => {
    expect(manifest.displayName).toBe(blockAfter('### Display name'))
    expect(manifest.description).toBe(blockAfter('### Description'))
    expect(manifest.categories).toEqual(blockAfter('## Categories').split('\n'))
    expect(manifest.keywords).toEqual(blockAfter('## Keywords').split('\n'))
    const [color, theme] = blockAfter('## Gallery banner').split(' ')
    expect(manifest.galleryBanner).toEqual({ color, theme })
  })

  it('stays within the Marketplace limits', () => {
    expect(manifest.keywords.length).toBeLessThanOrEqual(30)
    expect(new Set(manifest.keywords).size).toBe(manifest.keywords.length)
    for (const category of manifest.categories) {
      expect(CATEGORIES).toContain(category)
    }
    expect(manifest.galleryBanner.color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(['dark', 'light']).toContain(manifest.galleryBanner.theme)
    // A pre-release needs engines.vscode of 1.63 or later.
    const [major, minor] = /(\d+)\.(\d+)/.exec(manifest.engines.vscode)!.slice(1).map(Number)
    expect((major as number) * 1000 + (minor as number)).toBeGreaterThanOrEqual(1063)
  })

  it('keeps the publisher an obvious placeholder named in the open decisions', () => {
    expect(blockAfter('### Publisher')).toBe(manifest.publisher)
    expect(listing).toContain(`\`package.json\` holds \`${manifest.publisher}\``)
    expect(manifest.private).toBe(true)
  })

  it('points the icon at a PNG the build writes, not an SVG', () => {
    expect(manifest.icon).toBe('dist/icon.png')
    expect(ICON_SIZE).toBeGreaterThanOrEqual(128)
    const png = renderIcon(ICON_SIZE)
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([ICON_SIZE, ICON_SIZE])
  })

  it('draws the same mark as the Chrome extension', () => {
    expect(renderIcon(128).equals(encodePngRgba(128, 128, drawMark(128)))).toBe(true)
  })

  it('has no README image that the Marketplace would refuse', () => {
    const readme = fs.readFileSync(path.join(packageDir, 'README.md'), 'utf8')
    const images = [
      ...[...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map(match => match[1] as string),
      ...[...readme.matchAll(/<img[^>]*\bsrc="([^"]+)"/g)].map(match => match[1] as string),
    ]
    for (const image of images) {
      expect(image).toMatch(/^https:\/\//)
      expect(image).not.toMatch(/\.svg(\?|#|$)/i)
    }
  })

  it('leaves the listing kit out of the package', () => {
    const ignore = fs.readFileSync(path.join(packageDir, '.vscodeignore'), 'utf8')
    expect(ignore.split('\n')).toContain('store/**')
  })
})
