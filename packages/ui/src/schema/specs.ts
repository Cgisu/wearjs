import { ICON_NAMES } from './icons'
import { IMAGE_SRC_PATTERN } from './image'
import { BUTTON_ROLES, GLANCE_COLORS, ICON_SIZES, IMAGE_FITS, TEXT_ROLES } from './nodes'

/**
 * The render-tree schema as data. `nodes.ts` holds the TypeScript interfaces
 * the DSL is written against; this file describes the same contract in a
 * machine-readable form that drives validation, the generated reference, the
 * fixture coverage test and the renderer parity test. `specs.type-test.ts`
 * fails to compile when the two disagree on prop names or required-ness.
 *
 * Specs describe the SERIALIZED form (what a renderer receives). Where the
 * authored DSL form differs (handlers are functions, a metric value may be a
 * number) the prop's `doc` says so.
 *
 * Nothing here may be imported from `index.ts`: apps bundle the main barrel
 * without tree shaking, and this module carries documentation strings.
 */

export type PropKind =
  'string' | 'number' | 'boolean' | 'enum' | 'color' | 'handler' | 'nodes' | 'items'

export interface PropSpec {
  readonly kind: PropKind
  readonly required: boolean
  readonly doc: string
  /** Allowed values for `enum` and `color` props. */
  readonly values?: readonly string[]
  /** Inclusive numeric bounds `[min, max]` for `number` props. */
  readonly range?: readonly [number, number]
  /** True for `number` props that must be whole numbers. */
  readonly integer?: boolean
  /** Regular expression source (no flags) a `string` prop must match in full. */
  readonly pattern?: string
  /** For `items` props: the props of each element. */
  readonly itemProps?: Readonly<Record<string, PropSpec>>
}

export interface NodeSpec {
  readonly summary: string
  /** DSL function name. */
  readonly builder: string
  /** Component-layer name. */
  readonly component: string
  /** True when the node sends actions back to JS. */
  readonly interactive: boolean
  /** True when the node holds child nodes. */
  readonly container: boolean
  readonly props: Readonly<Record<string, PropSpec>>
}

export const NODE_SPECS = {
  screen: {
    summary: 'The root of every payload: an optional title above a body of nodes.',
    builder: 'screen',
    component: 'WScreen',
    interactive: false,
    container: true,
    props: {
      title: { kind: 'string', required: false, doc: 'Heading shown above the body.' },
      body: { kind: 'nodes', required: true, doc: 'The nodes of the screen, in order.' },
    },
  },
  text: {
    summary: 'A run of text styled by role and semantic color.',
    builder: 'text',
    component: 'WText',
    interactive: false,
    container: false,
    props: {
      value: {
        kind: 'string',
        required: true,
        doc: 'The text to show. The builder takes it as its first argument.',
      },
      role: {
        kind: 'enum',
        required: false,
        values: TEXT_ROLES,
        doc: 'Type-scale role; renderers map it to the platform scale.',
      },
      color: {
        kind: 'color',
        required: false,
        values: GLANCE_COLORS,
        doc: 'Semantic color of the text.',
      },
    },
  },
  metric: {
    summary: 'A labelled value, the workhorse of glanceable watch screens.',
    builder: 'metric',
    component: 'WMetric',
    interactive: false,
    container: false,
    props: {
      label: { kind: 'string', required: true, doc: 'What the value measures.' },
      value: {
        kind: 'string',
        required: true,
        doc: 'The value as a string; the builder also accepts a number and converts it.',
      },
      unit: { kind: 'string', required: false, doc: 'Unit shown next to the value.' },
      color: {
        kind: 'color',
        required: false,
        values: GLANCE_COLORS,
        doc: 'Semantic color of the value.',
      },
    },
  },
  list: {
    summary: 'A selectable list of labelled rows.',
    builder: 'list',
    component: 'WList',
    interactive: true,
    container: false,
    props: {
      items: {
        kind: 'items',
        required: true,
        doc: 'The rows of the list, in order.',
        itemProps: {
          id: {
            kind: 'string',
            required: true,
            doc: 'Stable row id, sent back as the action value on selection.',
          },
          label: { kind: 'string', required: true, doc: 'Primary text of the row.' },
          detail: { kind: 'string', required: false, doc: 'Secondary text of the row.' },
          icon: {
            kind: 'enum',
            required: false,
            values: ICON_NAMES,
            doc: 'Glyph drawn before the row text, by semantic icon name.',
          },
        },
      },
      onSelect: {
        kind: 'handler',
        required: false,
        doc: 'Handler id sent with the selected row id as the action value; the builder takes a function that receives the row id.',
      },
    },
  },
  button: {
    summary: 'A tappable button.',
    builder: 'button',
    component: 'WButton',
    interactive: true,
    container: false,
    props: {
      label: { kind: 'string', required: true, doc: 'Text of the button.' },
      onTap: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent as an action on tap; the builder takes a function.',
      },
      role: {
        kind: 'enum',
        required: false,
        values: BUTTON_ROLES,
        doc: 'Visual emphasis of the button.',
      },
      icon: {
        kind: 'enum',
        required: false,
        values: ICON_NAMES,
        doc: 'Glyph drawn before the label, by semantic icon name.',
      },
    },
  },
  progressRing: {
    summary: 'A circular progress indicator with an optional label.',
    builder: 'progressRing',
    component: 'WProgressRing',
    interactive: false,
    container: false,
    props: {
      value: {
        kind: 'number',
        required: true,
        range: [0, 1],
        doc: 'Progress from 0 to 1; the builder clamps out-of-range values.',
      },
      label: { kind: 'string', required: false, doc: 'Caption shown with the ring.' },
      color: {
        kind: 'color',
        required: false,
        values: GLANCE_COLORS,
        doc: 'Semantic color of the ring.',
      },
    },
  },
  spacer: {
    summary: 'Flexible empty space between nodes.',
    builder: 'spacer',
    component: 'WSpacer',
    interactive: false,
    container: false,
    props: {},
  },
  toggle: {
    summary: 'An on/off switch row.',
    builder: 'toggle',
    component: 'WToggle',
    interactive: true,
    container: false,
    props: {
      label: { kind: 'string', required: true, doc: 'Text beside the switch.' },
      value: { kind: 'boolean', required: true, doc: 'Whether the switch is on.' },
      onChange: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent with the new state as the action value, the string true or false; the builder takes a function that receives a boolean.',
      },
    },
  },
  card: {
    summary: 'A grouped container for child nodes, the layout building block.',
    builder: 'card',
    component: 'WCard',
    interactive: false,
    container: true,
    props: {
      body: { kind: 'nodes', required: true, doc: 'Child nodes of the card, in order.' },
    },
  },
  sectionHeader: {
    summary: 'A group heading above a run of items.',
    builder: 'sectionHeader',
    component: 'WSectionHeader',
    interactive: false,
    container: false,
    props: {
      label: {
        kind: 'string',
        required: true,
        doc: 'Heading text. The builder takes it as its only argument.',
      },
    },
  },
  divider: {
    summary: 'A hairline separator between items.',
    builder: 'divider',
    component: 'WDivider',
    interactive: false,
    container: false,
    props: {},
  },
  icon: {
    summary:
      'A glyph from the cross-platform icon set, drawn with SF Symbols on watchOS and Material icons on Wear OS.',
    builder: 'icon',
    component: 'WIcon',
    interactive: false,
    container: false,
    props: {
      name: {
        kind: 'enum',
        required: true,
        values: ICON_NAMES,
        doc: 'Semantic icon name. A renderer that does not know the name shows its unsupported treatment.',
      },
      color: {
        kind: 'color',
        required: false,
        values: GLANCE_COLORS,
        doc: 'Semantic color of the glyph.',
      },
      size: {
        kind: 'enum',
        required: false,
        values: ICON_SIZES,
        doc: 'Glyph size, small, medium or large; medium when omitted.',
      },
    },
  },
  image: {
    summary:
      'A picture bundled with the app, drawn with UIImage on watchOS and BitmapFactory on Wear OS.',
    builder: 'image',
    component: 'WImage',
    interactive: false,
    container: false,
    props: {
      src: {
        kind: 'string',
        required: true,
        pattern: IMAGE_SRC_PATTERN,
        doc: 'Path of a PNG or JPEG file under the app directory, written assets/<name>.png (or .jpg, .jpeg), each segment starting with a letter or digit and continuing with letters, digits, dot, underscore and hyphen.',
      },
      alt: {
        kind: 'string',
        required: false,
        doc: 'Description for assistive technology. Without it the image is decorative and hidden from it.',
      },
      height: {
        kind: 'number',
        required: false,
        integer: true,
        range: [16, 200],
        doc: 'Height in points or dp. Without it the image takes the width of the row and its own aspect ratio.',
      },
      fit: {
        kind: 'enum',
        required: false,
        values: IMAGE_FITS,
        doc: 'How the picture fills the box when height is set: contain (the whole picture, the default) or cover (fills the box and crops).',
      },
      radius: {
        kind: 'number',
        required: false,
        integer: true,
        range: [0, 32],
        doc: 'Corner radius in points or dp; 0 when omitted.',
      },
    },
  },
} as const satisfies Record<string, NodeSpec>

export type NodeTypeName = keyof typeof NODE_SPECS

/** Kinds that only the payload envelope uses. */
export type EnvelopeKind = PropKind | 'object'

export interface EnvelopeProp {
  readonly kind: EnvelopeKind
  readonly required: boolean
  readonly doc: string
}

/** The envelope around the screen that the JS side sends on every render. */
export const PAYLOAD_SPEC = {
  version: {
    kind: 'number',
    required: true,
    doc: 'Schema version; a shell refuses payloads newer than it supports.',
  },
  screen: { kind: 'object', required: true, doc: 'The screen node to draw.' },
  canGoBack: {
    kind: 'boolean',
    required: true,
    doc: 'True when the navigation stack has somewhere to pop to.',
  },
  theme: {
    kind: 'object',
    required: false,
    doc: 'Hex overrides for the semantic palette, keyed by color name; absent means brand defaults.',
  },
  renderId: {
    kind: 'number',
    required: false,
    doc: 'Monotonic id of this render, echoed with each action so JS can route it to the tree that was tapped.',
  },
  depth: {
    kind: 'number',
    required: false,
    doc: 'Screens below this one on the navigation stack, 0 at the root.',
  },
} as const satisfies Record<string, EnvelopeProp>

/** The payload a renderer sends back when the user acts. */
export const ACTION_SPEC = {
  handlerId: {
    kind: 'string',
    required: true,
    doc: 'Handler id from the tree, or the reserved id `__back` for the platform back gesture.',
  },
  value: {
    kind: 'string',
    required: false,
    doc: 'Action value, for example the selected row id or the new toggle state.',
  },
  renderId: {
    kind: 'number',
    required: false,
    doc: 'The renderId of the render the action came from, when the shell sent one.',
  },
} as const satisfies Record<string, EnvelopeProp>
