import * as fs from 'fs'
import * as path from 'path'
import { MANIFEST_DESCRIPTION, createManifest } from '../src/build/manifest'

const listing = fs.readFileSync(path.join(__dirname, 'listing.md'), 'utf8')

/** The first ```text block after the heading `heading` (exact line). */
const blockAfter = (heading: string): string => {
  const start = listing.split('\n').indexOf(heading)
  expect(start).toBeGreaterThanOrEqual(0)
  const rest = listing
    .split('\n')
    .slice(start + 1)
    .join('\n')
  const match = /```text\n([\s\S]*?)\n```/.exec(rest)
  if (!match) {
    throw new Error(`no text block after ${heading}`)
  }
  return match[1] as string
}

describe('Chrome Web Store listing', () => {
  const manifest = createManifest('0.1.0-alpha.1')

  it('has a summary of at most 132 characters that is the manifest description', () => {
    const summary = blockAfter('## Summary')
    expect(summary).not.toContain('\n')
    expect(summary.length).toBeLessThanOrEqual(132)
    expect(summary).toBe(MANIFEST_DESCRIPTION)
    expect(manifest.description).toBe(summary)
  })

  it('names the item as the manifest does', () => {
    expect(blockAfter('## Name')).toBe(manifest.name)
  })

  it('justifies no permission because the manifest asks for none', () => {
    expect(blockAfter('### Permission justification')).toMatch(/^None\. /)
    for (const key of ['permissions', 'host_permissions', 'optional_permissions']) {
      expect(manifest).not.toHaveProperty(key)
    }
  })

  it('states a single purpose and a privacy policy text', () => {
    expect(blockAfter('### Single purpose').length).toBeGreaterThan(0)
    expect(blockAfter('### Privacy policy')).toMatch(/does not collect, store or transmit/)
  })

  it('has a promo tile template of 440 x 280', () => {
    const tile = fs.readFileSync(path.join(__dirname, 'promo-tile.html'), 'utf8')
    expect(tile).toMatch(/width: 440px;/)
    expect(tile).toMatch(/height: 280px;/)
    // The built store icon is the only image; nothing is loaded from elsewhere.
    expect([...tile.matchAll(/src="([^"]+)"/g)].map(match => match[1])).toEqual(['icon-128.png'])
    expect(tile).not.toMatch(/https?:/)
    // The tile names the item as the store does.
    const title = /<h1>([\s\S]*?)<\/h1>/.exec(tile)?.[1] ?? ''
    expect(title.replace(/<[^>]+>/g, '')).toBe(manifest.name)
  })
})
