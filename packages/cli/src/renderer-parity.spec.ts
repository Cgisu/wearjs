import { COMMON_NODE_PROPS, NODE_KEY_MAX_LENGTH, NODE_SPECS } from '@wearjs/ui/schema'
import type { Platform, PropSpec } from '@wearjs/ui/schema'
import { renderTreeSwift } from './platforms/watchos-swift'
import { renderModelKt } from './platforms/wearos-kotlin'

/**
 * Renderer parity: every node and prop in the schema specs must be decoded by
 * every native renderer, and the renderers must not handle node types the specs
 * do not know. A prop whose spec names the platforms that honour it
 * (`platforms`) is decoded by the renderers of those platforms and by no
 * other. The checks read the generated Swift decoder and Kotlin parser as
 * text, so adding a node or prop to the specs without renderer support fails
 * here.
 */

/**
 * Specs that a renderer is known not to decode yet, as `'<type>.<prop>'` (or
 * `'<type>'` for a whole node). Each entry needs a comment naming the file and
 * what is missing. Empty means every renderer covers the full schema.
 */
const KNOWN_GAPS: { swift: string[]; kotlin: string[] } = {
  swift: [],
  kotlin: [],
}

const swiftSource = renderTreeSwift
const kotlinSource = renderModelKt('com.example.app')

/** `case "<type>":` branches of the Swift `init(from:)` switch, in order. */
const swiftDecoder = (): string => {
  const start = swiftSource.indexOf('switch type {')
  const end = swiftSource.indexOf('default:', start)
  if (start < 0 || end < 0) throw new Error('Swift node decoder not found')
  return swiftSource.slice(start, end)
}

/** `"<type>" ->` branches of the Kotlin `parseNode` when-expression, in order. */
const kotlinParser = (): string => {
  const start = kotlinSource.indexOf('private fun parseNode')
  const end = kotlinSource.indexOf('else ->', start)
  if (start < 0 || end < 0) throw new Error('Kotlin node parser not found')
  return kotlinSource.slice(start, end)
}

const branches = (source: string, marker: RegExp): Map<string, string> => {
  const found: { type: string; index: number }[] = []
  for (const match of source.matchAll(marker)) {
    found.push({ type: match[1], index: match.index ?? 0 })
  }
  const result = new Map<string, string>()
  found.forEach((entry, position) => {
    const next = found[position + 1]?.index ?? source.length
    result.set(entry.type, source.slice(entry.index, next))
  })
  return result
}

const swiftBranches = branches(swiftDecoder(), /^\s*case "(\w+)":/gm)
const kotlinBranches = branches(kotlinParser(), /^\s*"(\w+)" ->/gm)

const swiftReadsProp = (branch: string, prop: string): boolean =>
  new RegExp(`forKey: \\.${prop}\\b`).test(branch)
const kotlinReadsProp = (branch: string, prop: string): boolean =>
  new RegExp(`node\\.\\w+\\("${prop}"`).test(branch)

/** Swift decodes list items through the `ListItem` struct. */
const swiftItemStruct = (): string => {
  const match = swiftSource.match(/struct ListItem[^{]*\{[^}]*\}/)
  if (!match) throw new Error('Swift ListItem struct not found')
  return match[0]
}
const swiftReadsItemProp = (prop: string): boolean =>
  new RegExp(`let ${prop}:`).test(swiftItemStruct())
const kotlinReadsItemProp = (branch: string, prop: string): boolean =>
  new RegExp(`item\\.\\w+\\("${prop}"`).test(branch)

type Entry = [type: string, prop: string, spec: PropSpec]
const entries: Entry[] = Object.entries(NODE_SPECS)
  .filter(([type]) => type !== 'screen')
  .flatMap(([type, spec]) =>
    Object.entries<PropSpec>(spec.props).map(([prop, propSpec]): Entry => [type, prop, propSpec]),
  )
const nodeTypes = Object.keys(NODE_SPECS).filter(type => type !== 'screen')

const gapped = (side: keyof typeof KNOWN_GAPS, key: string): boolean =>
  KNOWN_GAPS[side].includes(key)

/** Whether the renderer of a platform is to decode a prop: every platform's when the spec names none. */
const honours = (spec: PropSpec, platform: Platform): boolean =>
  spec.platforms === undefined || spec.platforms.includes(platform)

describe('renderer parity', () => {
  it('finds the decoders it inspects', () => {
    expect(swiftBranches.size).toBeGreaterThan(0)
    expect(kotlinBranches.size).toBeGreaterThan(0)
  })

  describe.each(nodeTypes)('%s', type => {
    it('has a Swift decoder branch', () => {
      expect(swiftBranches.has(type) || gapped('swift', type)).toBe(true)
    })
    it('has a Kotlin parser branch', () => {
      expect(kotlinBranches.has(type) || gapped('kotlin', type)).toBe(true)
    })
  })

  it.each(entries)(
    '%s.%s is decoded by the Swift renderer where watchOS honours it',
    (type, prop, spec) => {
      if (gapped('swift', type) || gapped('swift', `${type}.${prop}`)) return
      expect(swiftReadsProp(swiftBranches.get(type) ?? '', prop)).toBe(honours(spec, 'watchos'))
      for (const item of Object.keys(spec.itemProps ?? {})) {
        expect(swiftReadsItemProp(item)).toBe(true)
      }
    },
  )

  it.each(entries)(
    '%s.%s is read by the Kotlin renderer where Wear OS honours it',
    (type, prop, spec) => {
      if (gapped('kotlin', type) || gapped('kotlin', `${type}.${prop}`)) return
      const branch = kotlinBranches.get(type) ?? ''
      expect(kotlinReadsProp(branch, prop)).toBe(honours(spec, 'wearos'))
      for (const item of Object.keys(spec.itemProps ?? {})) {
        expect(kotlinReadsItemProp(branch, item)).toBe(true)
      }
    },
  )

  it('handles no node type the specs do not define', () => {
    const known = new Set(nodeTypes)
    expect([...swiftBranches.keys()].filter(type => !known.has(type))).toEqual([])
    expect([...kotlinBranches.keys()].filter(type => !known.has(type))).toEqual([])
  })

  it('reads no prop the specs do not define', () => {
    const unknown: string[] = []
    for (const [type, branch] of swiftBranches) {
      const props = Object.keys(NODE_SPECS[type as keyof typeof NODE_SPECS]?.props ?? {})
      for (const match of branch.matchAll(/forKey: \.(\w+)/g)) {
        if (match[1] !== 'type' && !props.includes(match[1]))
          unknown.push(`swift ${type}.${match[1]}`)
      }
    }
    for (const [type, branch] of kotlinBranches) {
      const props = Object.keys(NODE_SPECS[type as keyof typeof NODE_SPECS]?.props ?? {})
      for (const match of branch.matchAll(/node\.\w+\("(\w+)"/g)) {
        if (match[1] !== 'type' && !props.includes(match[1]))
          unknown.push(`kotlin ${type}.${match[1]}`)
      }
    }
    expect(unknown).toEqual([])
  })

  it('keeps every KNOWN_GAPS entry real', () => {
    const valid = new Set([...nodeTypes, ...entries.map(([type, prop]) => `${type}.${prop}`)])
    for (const side of ['swift', 'kotlin'] as const) {
      for (const key of KNOWN_GAPS[side]) expect(valid.has(key)).toBe(true)
    }
  })
})

describe('renderer parity of the props every body node takes', () => {
  // The common props are decoded once, around each node: by KeyedNode in
  // Swift and by keyOf in Kotlin, not in the branch of each node type.
  const swiftKeyedNode = swiftSource.slice(
    swiftSource.indexOf('struct KeyedNode'),
    swiftSource.indexOf('func rowIdentities('),
  )
  const kotlinKeyOf = kotlinSource.slice(
    kotlinSource.indexOf('fun keyOf('),
    kotlinSource.indexOf('private fun parseNode'),
  )
  const props = Object.keys(COMMON_NODE_PROPS)

  it('finds the wrappers it inspects', () => {
    expect(props.length).toBeGreaterThan(0)
    expect(swiftKeyedNode).toContain('node = try BodyNode(from: decoder)')
    expect(kotlinKeyOf).toContain(
      'body.add(KeyedNode(keyOf(json), parseNode(json, own), dimmedOf(json)))',
    )
  })

  it.each(props)('%s is decoded by the Swift KeyedNode', prop => {
    expect(swiftKeyedNode).toMatch(
      new RegExp(`private enum CodingKeys: String, CodingKey \\{ case [\\w, ]*\\b${prop}\\b`),
    )
    expect(swiftReadsProp(swiftKeyedNode, prop)).toBe(true)
  })

  it.each(props)('%s is read by the Kotlin keyOf', prop => {
    expect(kotlinKeyOf).toContain(`json.opt("${prop}")`)
  })

  it('applies the length of the schema pattern', () => {
    expect(COMMON_NODE_PROPS.key.pattern).toBe(`^[\\s\\S]{1,${NODE_KEY_MAX_LENGTH}}$`)
    expect(swiftKeyedNode).toContain(`$0.utf16.count > ${NODE_KEY_MAX_LENGTH}`)
    expect(kotlinSource).toContain(`const val MAX_KEY_LENGTH = ${NODE_KEY_MAX_LENGTH}`)
    expect(kotlinKeyOf).toContain('it.length in 1..MAX_KEY_LENGTH')
  })
})
