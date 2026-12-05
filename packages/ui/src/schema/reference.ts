import { ICONS } from './icons'
import { IMAGE_SRC_PATTERN } from './image'
import { BUTTON_ROLES, GLANCE_COLORS, ICON_SIZES, TEXT_ROLES } from './nodes'
import { ACTION_SPEC, COMMON_NODE_PROPS, NODE_SPECS, PAYLOAD_SPEC, PLATFORM_NAMES } from './specs'
import type { EnvelopeProp, NodeSpec, Platform, PropSpec } from './specs'

/**
 * Markdown reference generated from the specs. The tables are emitted already
 * padded the way prettier formats them, so the output passes
 * `prettier --check` unchanged.
 */

const code = (text: string): string => `\`${text}\``

const table = (header: string[], rows: string[][]): string => {
  const widths = header.map((cell, column) =>
    Math.max(3, cell.length, ...rows.map(row => row[column].length)),
  )
  const line = (cells: string[]): string =>
    `| ${cells.map((cell, column) => cell.padEnd(widths[column])).join(' | ')} |`
  return [
    line(header),
    `| ${widths.map(width => '-'.repeat(width)).join(' | ')} |`,
    ...rows.map(line),
  ].join('\n')
}

const kindCell = (spec: PropSpec | EnvelopeProp): string => {
  const values = 'values' in spec && spec.values ? `: ${spec.values.join(', ')}` : ''
  const range = 'range' in spec && spec.range ? `, ${spec.range[0]} to ${spec.range[1]}` : ''
  const whole = 'integer' in spec && spec.integer ? ', whole' : ''
  const pattern = 'pattern' in spec && spec.pattern ? ', pattern' : ''
  return `${spec.kind}${values}${range}${whole}${pattern}`
}

/**
 * The sentence that follows the description of a prop that only some
 * platforms honour, for example `Honoured on Wear OS only.`; empty for a prop
 * every platform honours.
 */
export const platformNote = (spec: PropSpec | EnvelopeProp): string => {
  const platforms = 'platforms' in spec ? spec.platforms : undefined
  if (platforms === undefined) {
    return ''
  }
  const names = (Object.keys(PLATFORM_NAMES) as Platform[])
    .filter(platform => platforms.includes(platform))
    .map(platform => PLATFORM_NAMES[platform])
  return names.length === Object.keys(PLATFORM_NAMES).length
    ? ''
    : ` Honoured on ${names.join(' and ')} only.`
}

const propRows = (props: Readonly<Record<string, PropSpec | EnvelopeProp>>): string[][] =>
  Object.entries(props).map(([name, spec]) => [
    code(name),
    kindCell(spec),
    spec.required ? 'yes' : 'no',
    `${spec.doc}${platformNote(spec)}`,
  ])

const PROP_HEADER = ['Prop', 'Kind', 'Required', 'Description']

/** The full reference, as Markdown with no trailing newline. */
export function renderReference(): string {
  const blocks: string[] = []

  blocks.push(
    '### Nodes',
    table(
      ['Node', 'Component', 'Summary'],
      Object.entries(NODE_SPECS).map(([type, spec]) => [
        code(type),
        code(spec.component),
        spec.summary,
      ]),
    ),
  )

  blocks.push(
    '### Props of every node',
    `Every node of a body takes these props besides its own; the ${code('screen')} root does not. They are not repeated in the tables below.`,
    table(PROP_HEADER, propRows(COMMON_NODE_PROPS)),
  )

  for (const [type, spec] of Object.entries(NODE_SPECS)) {
    const traits = [
      spec.interactive ? 'Interactive.' : 'Not interactive.',
      spec.container ? 'Holds child nodes.' : 'Leaf node.',
    ].join(' ')
    blocks.push(`### ${code(type)}`, `${spec.summary} ${traits}`)
    const props: Readonly<Record<string, PropSpec>> = spec.props
    if (Object.keys(props).length === 0) {
      blocks.push('No props.')
      continue
    }
    blocks.push(table(PROP_HEADER, propRows(props)))
    for (const [name, prop] of Object.entries(props)) {
      if (prop.itemProps) {
        blocks.push(`Each entry of ${code(name)}:`, table(PROP_HEADER, propRows(prop.itemProps)))
      }
    }
    const differences = (spec as NodeSpec).differences ?? {}
    const platforms = (Object.keys(PLATFORM_NAMES) as Platform[]).filter(
      platform => differences[platform] !== undefined,
    )
    if (platforms.length > 0) {
      blocks.push(
        'How the platforms draw it differently:',
        table(
          ['Platform', 'Difference'],
          platforms.map(platform => [PLATFORM_NAMES[platform], differences[platform] as string]),
        ),
      )
    }
  }

  blocks.push(
    '### Semantic colors',
    `Colors are names, never raw values. Each renderer maps them to its own palette, and an app theme can override every name except ${code('default')}. Values: ${GLANCE_COLORS.map(code).join(', ')}.`,
    '### Roles',
    table(
      ['Used by', 'Values'],
      [
        ['Text role', TEXT_ROLES.map(code).join(', ')],
        ['Button role', BUTTON_ROLES.map(code).join(', ')],
      ],
    ),
    '### Icons',
    `The glyphs of ${code('icon')} nodes and of the ${code('icon')} prop of buttons and list items, in sizes ${ICON_SIZES.map(code).join(', ')}. Each name maps to an SF Symbol on watchOS and, on Wear OS, to a Material icon of ${code('material-icons-core')} or to a vector built from path data drawn for wear.js.`,
    table(
      ['Name', 'SF Symbol', 'Wear OS glyph'],
      Object.entries(ICONS).map(([name, mapping]) => [
        code(name),
        code(mapping.sf),
        'material' in mapping ? code(mapping.material) : 'vector drawn for wear.js',
      ]),
    ),
    '### Image sources',
    `The ${code('src')} of an ${code('image')} node is a file of the app directory, written ${code('assets/<path>.png')}, ${code('.jpg')} or ${code('.jpeg')}. The path must match this regular expression, written without flags, in every layer (validator, ${code('wear sync')}, dev server, preview and each shell):`,
    ['```text', IMAGE_SRC_PATTERN, '```'].join('\n'),
    '### Payload envelope',
    'Sent to the renderer on every render.',
    table(PROP_HEADER, propRows(PAYLOAD_SPEC)),
    '### Action payload',
    'Sent back by the renderer when the user acts.',
    table(PROP_HEADER, propRows(ACTION_SPEC)),
  )

  return blocks.join('\n\n')
}
