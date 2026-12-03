import type { ConfigFinding } from './findings'
import { applyEdits } from './jsonedit'
import {
  changesCapabilities,
  fixEdit,
  fixOptions,
  planFix,
  quickFixes,
  rangesTouch,
} from './quickfix'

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
        index: 0,
        alternative: false,
      },
    ])
  })

  it('offers each alternative of a finding as its own fix, including one on package.json', () => {
    const PACKAGE = '{\n  "name": "app",\n  "dependencies": {}\n}\n'
    const withFixes = finding({
      id: 'capability-without-plugin-health',
      level: 'warning',
      path: ['capabilities', 'push'],
      fixes: [
        {
          title: 'Turn off capabilities.push',
          edits: [{ path: ['capabilities', 'push'], value: false }],
        },
        {
          title: 'Add @wearjs/plugin-notifications to package.json',
          edits: [
            {
              file: 'package.json',
              path: ['dependencies', '@wearjs/plugin-notifications'],
              value: '^0.1.0',
            },
          ],
        },
      ],
    })
    const fixes = quickFixes([withFixes], CONFIG, file =>
      file === 'package.json' ? PACKAGE : undefined,
    )
    expect(fixes.map(fix => [fix.title, fix.index, fix.alternative, fix.keys])).toEqual([
      ['Turn off capabilities.push', 0, true, ['capabilities.push']],
      [
        'Add @wearjs/plugin-notifications to package.json',
        1,
        true,
        ['package.json:dependencies.@wearjs/plugin-notifications'],
      ],
    ])
    expect(changesCapabilities(fixes[0])).toBe(true)
    expect(changesCapabilities(fixes[1])).toBe(false)
    // Without a readable package.json the second one cannot be made.
    expect(quickFixes([withFixes], CONFIG).map(fix => fix.index)).toEqual([0])
    const plan = planFix(CONFIG, fixOptions(withFixes)[1].edits, () => PACKAGE)
    if (!plan.ok) {
      throw new Error(plan.reason)
    }
    expect(plan.changes).toHaveLength(1)
    expect(plan.changes[0].file).toBe('package.json')
    expect(applyEdits(PACKAGE, [plan.changes[0].edit])).toBe(
      '{\n  "name": "app",\n  "dependencies": {\n    "@wearjs/plugin-notifications": "^0.1.0"\n  }\n}\n',
    )
  })

  it('titles a single fix with the finding and alternatives with their own titles', () => {
    expect(fixOptions(finding({}))).toEqual([])
    expect(fixOptions(finding({ edits: [{ path: ['a'], value: 1 }] }))).toEqual([
      {
        title: 'Remove "notifications": false from "capabilities" in wear.config.json',
        edits: [{ path: ['a'], value: 1 }],
      },
    ])
    expect(
      fixOptions(finding({ fixes: [{ title: 'Set a.', edits: [{ path: ['a'], value: 1 }] }] })),
    ).toEqual([{ title: 'Set a', edits: [{ path: ['a'], value: 1 }] }])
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
