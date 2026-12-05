import * as fs from 'fs'
import * as path from 'path'
import { platformNote, renderReference } from './schema'
import type { PropSpec } from './schema'

const readmePath = path.join(__dirname, '..', 'README.md')
const START = '<!-- reference:start -->'
const END = '<!-- reference:end -->'

describe('generated reference', () => {
  it('matches the README section (UPDATE_REFERENCE=1 rewrites it)', () => {
    const readme = fs.readFileSync(readmePath, 'utf8')
    const start = readme.indexOf(START)
    const end = readme.indexOf(END)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)

    const section = `${START}\n\n${renderReference()}\n\n${END}`
    const current = readme.slice(start, end + END.length)

    if (process.env.UPDATE_REFERENCE === '1') {
      fs.writeFileSync(
        readmePath,
        readme.replace(current, () => section),
      )
      return
    }
    expect(current).toBe(section)
  })

  it('renders every node and the envelope', () => {
    const reference = renderReference()
    for (const heading of [
      '### `card`',
      '### Semantic colors',
      '### Payload envelope',
      '### Action payload',
    ]) {
      expect(reference).toContain(heading)
    }
  })

  it('names the platforms that honour a prop when some do not', () => {
    const prop: PropSpec = { kind: 'boolean', required: false, doc: 'A prop.' }
    expect(platformNote(prop)).toBe('')
    expect(platformNote({ ...prop, platforms: ['wearos'] })).toBe(' Honoured on Wear OS only.')
    expect(platformNote({ ...prop, platforms: ['watchos'] })).toBe(' Honoured on watchOS only.')
    expect(platformNote({ ...prop, platforms: ['wearos', 'watchos'] })).toBe('')
  })
})
