import * as fs from 'fs'
import * as path from 'path'
import { GUIDE_PATH, PANEL_CSS, guideUrl, panelHtml } from './pages'

describe('the panel page', () => {
  it('leads to a page of the guide that exists', () => {
    const root = path.resolve(__dirname, '../../../..')
    expect(fs.existsSync(path.join(root, GUIDE_PATH)), GUIDE_PATH).toBe(true)
  })

  it('derives the guide address from a GitHub repository URL', () => {
    const expected = `https://github.com/Cgisu/wearjs/blob/main/${GUIDE_PATH}`
    expect(guideUrl('git+https://github.com/Cgisu/wearjs.git')).toBe(expected)
    expect(guideUrl('https://github.com/Cgisu/wearjs')).toBe(expected)
    expect(guideUrl('git@github.com:Cgisu/wearjs.git')).toBeUndefined()
    expect(guideUrl('https://example.com/Cgisu/wearjs.git')).toBeUndefined()
    expect(guideUrl(undefined)).toBeUndefined()
  })

  it('says there is no app and what to open, with the guide link when there is one', () => {
    const html = panelHtml('https://github.com/o/r/blob/main/docs/guide/chrome-extension.md')
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('No wear.js app on this page.')
    expect(text).toContain('Open a page served by wear dev.')
    expect(html).toContain(
      '<a href="https://github.com/o/r/blob/main/docs/guide/chrome-extension.md" target="_blank" rel="noopener noreferrer">',
    )
    expect(panelHtml()).not.toContain('<a ')
  })

  it('offers to open a session file while the tab has no app', () => {
    const html = panelHtml()
    const empty = html.slice(
      html.indexOf('<div id="wear-empty"'),
      html.indexOf('<div id="wear-root"'),
    )
    expect(empty).toContain('<button id="wear-open" type="button">Open a session file</button>')
  })

  it('has a target selector for device sessions, hidden until the page lists one', () => {
    expect(panelHtml()).toContain(
      '<div id="wear-targets" hidden>\n<label for="wear-target">Target</label>\n<select id="wear-target"></select>\n</div>',
    )
  })

  it('escapes the link and carries no inline script or style', () => {
    const html = panelHtml('https://x.test/"><script>')
    expect(html).not.toContain('"><script>')
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/)
    expect(html).not.toMatch(/<style|style="/)
  })

  it('has a light and a dark palette', () => {
    expect(PANEL_CSS).toContain(":root[data-scheme='dark']")
    expect(PANEL_CSS).toContain('color-scheme: light')
  })
})
