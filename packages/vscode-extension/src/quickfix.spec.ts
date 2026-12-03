import type { ConfigFinding } from './findings'
import { applyEdits } from './jsonedit'
import { changesCapabilities, fixEdit, quickFixes, rangesTouch } from './quickfix'

const CONFIG = `{
  // The app
  "appId": "com.example.app",
  "capabilities": {
    "push": true,
    "notifications": false
  }
}
`

const finding = (over: Partial<ConfigFinding>): ConfigFinding => ({
  id: 'config-invalid',
  level: 'problem',
  message: 'm',
  fix: 'Remove "notifications": false from "capabilities" in wear.config.json.',
  path: ['capabilities', 'push'],
  ...over,
})

const fixed = (text: string, over: Partial<ConfigFinding>): string => {
  const result = fixEdit(text, finding(over).edits ?? [])
  if (!result.ok) {
    throw new Error(result.reason)
  }
  return result.edit ? applyEdits(text, [result.edit]) : text
}

describe('fixEdit', () => {
  it('makes the edits in order, each on the text the one before left, keeping comments', () => {
    const text = fixed(CONFIG, {
      edits: [
        { path: ['capabilities', 'notifications'], remove: true },
        { path: ['watchos', 'healthShareUsageDescription'], value: 'TODO: say why' },
        { path: ['watchos', 'healthUpdateUsageDescription'], value: 'TODO: say why too' },
      ],
    })
    expect(text).toBe(`{
  // The app
  "appId": "com.example.app",
  "capabilities": {
    "push": true
  },
  "watchos": {
    "healthShareUsageDescription": "TODO: say why",
    "healthUpdateUsageDescription": "TODO: say why too"
  }
}
`)
  })

  it('gives one replacement of the span that changed', () => {
    const result = fixEdit(CONFIG, [{ path: ['capabilities', 'push'], value: false }])
    expect(result).toEqual({
      ok: true,
      edit: { offset: CONFIG.indexOf('true'), length: 3, text: 'fals' },
    })
  })

  it('needs no edit when the fix is already there, and refuses one that does not apply', () => {
    expect(fixEdit(CONFIG, [{ path: ['capabilities', 'push'], value: true }])).toEqual({
      ok: true,
      edit: undefined,
    })
    expect(fixEdit(CONFIG, [{ path: ['appId', 'x'], value: 1 }]).ok).toBe(false)
    expect(fixEdit('{', [{ path: ['a'], value: 1 }]).ok).toBe(false)
  })
})

describe('quickFixes', () => {
  it('offers one fix per finding with edits, at its key, titled with its fix', () => {
    const fixes = quickFixes(
      [
        finding({ edits: [{ path: ['capabilities', 'notifications'], remove: true }] }),
        finding({ id: 'network-allow-missing', path: ['network', 'allow'] }),
      ],
      // The CLI reads plain JSON; the diagnostics are placed in it.
      CONFIG.replace('  // The app\n', ''),
    )
    expect(fixes).toEqual([
      {
        title: 'Remove "notifications": false from "capabilities" in wear.config.json',
        findingId: 'config-invalid',
        path: ['capabilities', 'push'],
        range: { start: { line: 3, character: 4 }, end: { line: 3, character: 10 } },
        keys: ['capabilities.notifications'],
      },
    ])
  })

  it('leaves out a fix that changes nothing or cannot be made', () => {
    expect(
      quickFixes(
        [
          finding({ edits: [{ path: ['capabilities', 'push'], value: true }] }),
          finding({ edits: [{ path: ['appId', 'x'], value: 1 }] }),
        ],
        CONFIG,
      ),
    ).toEqual([])
  })
})

describe('rangesTouch and changesCapabilities', () => {
  const range = (a: number, b: number, c: number, d: number) => ({
    start: { line: a, character: b },
    end: { line: c, character: d },
  })

  it('treats a cursor inside or at the edge of a range as touching it', () => {
    expect(rangesTouch(range(4, 4, 4, 10), range(4, 7, 4, 7))).toBe(true)
    expect(rangesTouch(range(4, 4, 4, 10), range(4, 10, 4, 10))).toBe(true)
    expect(rangesTouch(range(4, 4, 4, 10), range(0, 0, 9, 0))).toBe(true)
    expect(rangesTouch(range(4, 4, 4, 10), range(5, 0, 5, 0))).toBe(false)
    expect(rangesTouch(range(4, 4, 4, 10), range(4, 0, 4, 3))).toBe(false)
  })

  it('says when a fix changes a capability', () => {
    expect(changesCapabilities({ keys: ['capabilities.health'] })).toBe(true)
    expect(changesCapabilities({ keys: ['watchos.motionUsageDescription'] })).toBe(false)
  })
})
