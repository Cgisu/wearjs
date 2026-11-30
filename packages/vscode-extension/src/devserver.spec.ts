import { DevOutputParser } from './devserver'

const URL_LINE = 'wear dev: http://127.0.0.1:5798/\n'
const EMBED_LINE = `embed: http://127.0.0.1:5798/?embed=${'a1'.repeat(24)}\n`
const URLS = {
  url: 'http://127.0.0.1:5798/',
  embedUrl: `http://127.0.0.1:5798/?embed=${'a1'.repeat(24)}`,
}

describe('DevOutputParser', () => {
  it('reads both lines from one chunk', () => {
    expect(new DevOutputParser().feed(URL_LINE + EMBED_LINE)).toEqual(URLS)
  })

  it('reads lines split across chunks, even in the middle of a word', () => {
    const parser = new DevOutputParser()
    const text = URL_LINE + EMBED_LINE
    const results = []
    for (let at = 0; at < text.length; at += 7) {
      results.push(parser.feed(text.slice(at, at + 7)))
    }
    expect(results.filter(Boolean)).toEqual([URLS])
    expect(results[results.length - 1]).toEqual(URLS)
  })

  it('ignores build output before and between the lines', () => {
    const parser = new DevOutputParser()
    expect(parser.feed('rebuilt in 12 ms (3.0 kB)\nbuild failed:\nerror: x\n')).toBeUndefined()
    expect(parser.feed(URL_LINE)).toBeUndefined()
    expect(parser.feed('[app] embed: http://evil.example/\n')).toBeUndefined()
    expect(parser.feed(EMBED_LINE)).toEqual(URLS)
  })

  it('accepts the lines in either order and with CRLF or color codes', () => {
    const parser = new DevOutputParser()
    expect(parser.feed(EMBED_LINE.replace('\n', '\r\n'))).toBeUndefined()
    expect(parser.feed(`\u001b[36m${URL_LINE}`)).toEqual(URLS)
  })

  it('reports the result once', () => {
    const parser = new DevOutputParser()
    expect(parser.feed(URL_LINE + EMBED_LINE)).toEqual(URLS)
    expect(parser.feed('more\n')).toBeUndefined()
  })

  it('takes a last line without a newline when the stream ends', () => {
    const parser = new DevOutputParser()
    parser.feed(URL_LINE)
    expect(parser.feed(EMBED_LINE.trim())).toBeUndefined()
    expect(parser.end()).toEqual(URLS)
  })

  it('refuses addresses that are not loopback http', () => {
    const parser = new DevOutputParser()
    expect(
      parser.feed('wear dev: https://127.0.0.1:1/\nembed: http://example.com/?embed=x\n'),
    ).toBeUndefined()
    expect(parser.feed('wear dev: not a url\n')).toBeUndefined()
  })

  it('gives nothing when the server ends before printing them', () => {
    const parser = new DevOutputParser()
    parser.feed('Port 5180 is already in use.\n')
    expect(parser.end()).toBeUndefined()
  })
})
