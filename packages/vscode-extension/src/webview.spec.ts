import { escapeHtml, failureHtml, previewCsp, previewHtml, startingHtml } from './webview'

const FRAME = `http://127.0.0.1:5798/?embed=${'0f'.repeat(24)}`

describe('the preview page', () => {
  it('carries exactly the documented policy', () => {
    const html = previewHtml(FRAME)
    expect(previewCsp('http://127.0.0.1:5798')).toBe(
      "default-src 'none'; frame-src http://127.0.0.1:5798; style-src 'unsafe-inline'",
    )
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src http://127.0.0.1:5798; style-src 'unsafe-inline'">`,
    )
  })

  it('frames the embed URL and nothing else', () => {
    const html = previewHtml(FRAME)
    expect(html).toContain(`<iframe src="${FRAME}"`)
    expect(html.match(/<iframe/g)).toHaveLength(1)
    expect(html).not.toContain('<script')
  })

  it('uses the origin of a forwarded address as the frame source', () => {
    const forwarded = 'https://abc-5798.app.example.dev/?embed=t0k3n'
    expect(previewHtml(forwarded)).toContain('frame-src https://abc-5798.app.example.dev;')
  })

  it('escapes the URL in the attribute', () => {
    const html = previewHtml('http://127.0.0.1:1/?a="><script>alert(1)</script>&b=\'')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&quot;&gt;&lt;script&gt;')
    expect(html).toContain('&amp;b=&#39;')
  })

  it('escapes text', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;',
    )
  })
})

describe('the other pages', () => {
  it('shows a failure with the last lines of output, escaped, and frames nothing', () => {
    const html = failureHtml('The dev server exited with code 1.', [
      'Port 5180 is in use.',
      '<b>x</b>',
    ])
    expect(html).toContain('The preview is not running')
    expect(html).toContain('The dev server exited with code 1.')
    expect(html).toContain('Port 5180 is in use.\n&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
    expect(html).not.toContain('<iframe')
  })

  it('omits the output block when there is none', () => {
    expect(failureHtml('x', [])).not.toContain('<pre>')
  })

  it('shows the project while starting', () => {
    expect(startingHtml('my <app>')).toContain('my &lt;app&gt;')
  })
})
