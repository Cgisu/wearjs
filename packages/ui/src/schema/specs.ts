import { ICON_NAMES } from './icons'
import { IMAGE_SRC_PATTERN } from './image'
import {
  ANIMATE_HINTS,
  BUTTON_ROLES,
  DIMMED_HINTS,
  GAPS,
  GLANCE_COLORS,
  ICON_SIZES,
  IMAGE_FITS,
  ROW_ALIGNMENTS,
  ROW_ARRANGEMENTS,
  STACK_ALIGNMENTS,
  TEXT_ROLES,
} from './nodes'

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
  /**
   * The platforms whose renderers honour the prop; every platform's when
   * absent. A renderer of a platform left out does not decode the prop, the
   * generated reference names the platforms beside it, and the inspector
   * warns when a node sets it.
   */
  readonly platforms?: readonly Platform[]
}

export interface NodeSpec {
  readonly summary: string
  /** The internal node builder (`builders.ts`) behind the component; not exported from the package. */
  readonly builder: string
  /** The public component an app calls, e.g. `WText`. */
  readonly component: string
  /** True when the node sends actions back to JS. */
  readonly interactive: boolean
  /** True when the node holds child nodes. */
  readonly container: boolean
  readonly props: Readonly<Record<string, PropSpec>>
  /**
   * How one platform's renderer draws the node differently from the other's,
   * one sentence per platform; absent where they draw it alike. The generated
   * reference and the inspector show it.
   */
  readonly differences?: Readonly<Partial<Record<Platform, string>>>
}

/** The platforms whose renderers implement the schema. */
export type Platform = 'watchos' | 'wearos'

/** The name of each platform, in the order the reference lists them. */
export const PLATFORM_NAMES: Readonly<Record<Platform, string>> = {
  watchos: 'watchOS',
  wearos: 'Wear OS',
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
        doc: 'The text to show. The component takes it as its first argument.',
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
      animate: {
        kind: 'enum',
        required: false,
        values: ANIMATE_HINTS,
        doc: "Motion for a change of the value: `value` draws the new value with the platform motion for a changing value (watchOS: a numeric text transition on a metric, a fade on a text; Wear OS: a crossfade). Honoured only when the node and every container above it have a `key`. Never drawn while the screen is dimmed, under reduced motion, on the first render of a screen, after a navigation or on the render that follows a control's change. Without it a new value is drawn at once.",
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
        doc: 'The value as a string; the component also accepts a number and converts it.',
      },
      unit: { kind: 'string', required: false, doc: 'Unit shown next to the value.' },
      color: {
        kind: 'color',
        required: false,
        values: GLANCE_COLORS,
        doc: 'Semantic color of the value.',
      },
      animate: {
        kind: 'enum',
        required: false,
        values: ANIMATE_HINTS,
        doc: "Motion for a change of the value: `value` draws the new value with the platform motion for a changing value (watchOS: a numeric text transition on a metric, a fade on a text; Wear OS: a crossfade). Honoured only when the node and every container above it have a `key`. Never drawn while the screen is dimmed, under reduced motion, on the first render of a screen, after a navigation or on the render that follows a control's change. Without it a new value is drawn at once.",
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
            doc: "Stable row id, sent back as the action value on selection; also the row's identity, unique within the list.",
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
        doc: 'Handler id sent with the selected row id as the action value; the component takes a function that receives the row id.',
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
        doc: 'Handler id sent as an action on tap; the component takes a function.',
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
      primaryAction: {
        kind: 'boolean',
        required: false,
        doc: "The screen's primary action, at most one per screen: Double Tap on watchOS 11 and later; on Wear OS the first multifunction button, and the one-handed gesture of a Wear OS 7 watch that has one.",
      },
      iconOnly: {
        kind: 'boolean',
        required: false,
        doc: 'Draw the glyph of icon alone; the label stays the name VoiceOver and TalkBack read. Needs icon; a renderer that does not know the icon draws the label. False when omitted, in a row too.',
      },
    },
    differences: {
      watchos:
        'A button drawn as its glyph alone is a bordered button as wide as one with a label: the full width outside a row, its share inside one.',
      wearos:
        'A button drawn as its glyph alone is the round icon button of Wear Material 3, centred, outside a row as inside one. Outside a row, a label longer than two lines ends in an ellipsis after the second; watchOS draws all of it.',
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
        doc: 'Progress from 0 to 1; the component clamps out-of-range values.',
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
    summary:
      'Flexible empty space between nodes. In a row it takes the width its neighbours leave and pushes them apart; a row drawn top to bottom leaves it out.',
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
        doc: 'Handler id sent with the new state as the action value, the string true or false; the component takes a function that receives a boolean.',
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
  stack: {
    summary:
      "Child nodes top to bottom as one group, without a card's surface. At the top of a screen it is one row of the screen's list. It holds every body node except a stack, a card and a list; inside a row, only text, metric, icon, image with a height and progressRing.",
    builder: 'stack',
    component: 'WStack',
    interactive: false,
    container: true,
    props: {
      body: {
        kind: 'nodes',
        required: true,
        doc: 'Child nodes of the stack, top to bottom. A stack, a card or a list among them is reported and drawn as unsupported, and inside a row any node other than text, metric, icon, image with a height and progressRing.',
      },
      gap: {
        kind: 'enum',
        required: false,
        values: GAPS,
        doc: 'Space between the children, a name each renderer maps to its own spacing; medium when omitted.',
      },
      align: {
        kind: 'enum',
        required: false,
        values: STACK_ALIGNMENTS,
        doc: 'Where the children sit across the width, and how the lines of its texts align: start, center or end, with start and end following the layout direction; center when omitted.',
      },
    },
    differences: {
      watchos:
        'Consecutive chips in a stack form a row that scrolls sideways from the leading edge, whatever the align of the stack.',
    },
  },
  row: {
    summary:
      "Child nodes side by side, or top to bottom when they do not fit on one line; each renderer decides from the natural widths of the children. At the top of a screen it is one row of the screen's list. It holds at most three nodes besides spacers: text, metric (drawn smaller), icon, image with a height, progressRing, button, spacer and a stack of those leaves.",
    builder: 'row',
    component: 'WRow',
    interactive: false,
    container: true,
    props: {
      body: {
        kind: 'nodes',
        required: true,
        doc: 'Child nodes, from the start edge. A node the row cannot hold is reported and drawn as unsupported, and a row of more than three nodes besides spacers is reported and draws its first three and one unsupported placeholder for the rest. Three buttons fit only when each is drawn as its glyph alone (iconOnly).',
      },
      gap: {
        kind: 'enum',
        required: false,
        values: GAPS,
        doc: 'Space between the children, a name each renderer maps to its own spacing; medium when omitted.',
      },
      align: {
        kind: 'enum',
        required: false,
        values: ROW_ALIGNMENTS,
        doc: "Where the children sit across the row's height: top, center or bottom; center when omitted.",
      },
      arrange: {
        kind: 'enum',
        required: false,
        values: ROW_ARRANGEMENTS,
        doc: 'How the row gives out its width: equal shares, each child centred in its share (the default), or each child at its own width with the group at the start, the center or the end. Spacers take the width that is left. Start and end follow the layout direction.',
      },
    },
    differences: {
      watchos:
        'A button in a row is a capsule that fills its share of the width when the row gives out equal shares.',
      wearos:
        'A button in a row keeps its own width: a compact button with its label, or a round icon button when drawn as its glyph alone, at the small size in a row of three nodes.',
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
        doc: 'Heading text. The component takes it as its first argument.',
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
      'A glyph from the cross-platform icon set, drawn with SF Symbols on watchOS and with Material icons or vectors drawn for wear.js on Wear OS.',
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
  slider: {
    summary:
      'Pick a number in a range, drawn as the platform slider with decrease and increase buttons.',
    builder: 'slider',
    component: 'WSlider',
    interactive: true,
    container: false,
    props: {
      value: {
        kind: 'number',
        required: true,
        doc: 'Current value, from min to max. A value outside the range is a validation error, not clamped.',
      },
      min: {
        kind: 'number',
        required: false,
        doc: 'Lowest value; 0 when omitted. Must be below max.',
      },
      max: { kind: 'number', required: false, doc: 'Highest value; 1 when omitted.' },
      step: {
        kind: 'number',
        required: false,
        doc: 'Distance between values, at least 0.000001 and at most max minus min; a tenth of the range when omitted. Values are min plus whole multiples of the step; when the step does not divide the range the last value is the last one below max.',
      },
      label: {
        kind: 'string',
        required: false,
        doc: 'Shown above the control and announced by assistive technology.',
      },
      color: {
        kind: 'color',
        required: false,
        values: GLANCE_COLORS,
        doc: 'Semantic color of the filled part of the bar.',
      },
      onChange: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent with the new value as the action value, a plain decimal string with at most 9 decimals (for example 0.3); the registry parses it, snaps it to the step grid and drops anything else. The component takes a function that receives a number.',
      },
    },
  },
  stepper: {
    summary: 'Raise or lower a number one step at a time, showing the value.',
    builder: 'stepper',
    component: 'WStepper',
    interactive: true,
    container: false,
    props: {
      value: {
        kind: 'number',
        required: true,
        doc: 'Current value; between min and max where those are given, otherwise a validation error.',
      },
      min: {
        kind: 'number',
        required: false,
        doc: 'Lowest value; without it the value is unbounded below. When present it is the origin of the step grid.',
      },
      max: {
        kind: 'number',
        required: false,
        doc: 'Highest value; without it the value is unbounded above. Must be above min.',
      },
      step: {
        kind: 'number',
        required: false,
        doc: 'Distance between values, at least 0.000001 and, with both bounds, at most max minus min; 1 when omitted. Without min the grid starts at the current value.',
      },
      label: {
        kind: 'string',
        required: false,
        doc: 'Describes the value; shown above it and announced by assistive technology.',
      },
      unit: { kind: 'string', required: false, doc: 'Shown after the value.' },
      onChange: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent with the new value as the action value, a plain decimal string with at most 9 decimals; the registry parses it, snaps it to the step grid and drops anything else. The component takes a function that receives a number.',
      },
    },
  },
  chip: {
    summary:
      'A compact pill that is tapped, optionally selected. Consecutive chips form one row that scrolls sideways on watchOS and wraps on Wear OS.',
    builder: 'chip',
    component: 'WChip',
    interactive: true,
    container: false,
    props: {
      label: { kind: 'string', required: true, doc: 'Text of the chip.' },
      selected: {
        kind: 'boolean',
        required: false,
        doc: 'Draw the chip as selected; false when omitted.',
      },
      icon: {
        kind: 'enum',
        required: false,
        values: ICON_NAMES,
        doc: 'Glyph drawn before the label, by semantic icon name.',
      },
      onTap: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent as an action on tap; the component takes a function.',
      },
    },
  },
  picker: {
    summary:
      "One value chosen from a list of options, or a number from min to max on a grid of whole steps, with the platform's picker. A picker takes one form only.",
    builder: 'picker',
    component: 'WPicker',
    interactive: true,
    container: false,
    props: {
      label: {
        kind: 'string',
        required: true,
        doc: 'Names the value: shown with the picker and read by VoiceOver and TalkBack.',
      },
      options: {
        kind: 'items',
        required: false,
        doc: 'Options form: the choices in order, 1 to 100. A picker with options takes no min, max, step, minDigits or unit.',
        itemProps: {
          id: {
            kind: 'string',
            required: true,
            doc: 'Sent back as the action value when the option is chosen; unique within the picker.',
          },
          label: { kind: 'string', required: true, doc: 'Text of the option.' },
        },
      },
      min: {
        kind: 'number',
        required: false,
        doc: 'Range form: the lowest value, below max; required with max.',
      },
      max: {
        kind: 'number',
        required: false,
        doc: 'Range form: the highest value; required with min.',
      },
      step: {
        kind: 'number',
        required: false,
        doc: 'Range form: the distance between values, at least 0.000001 and at most max minus min; 1 when omitted. Values are min plus whole steps, at most 1000 of them; when the step does not divide the range the last value is the last one below max.',
      },
      minDigits: {
        kind: 'number',
        required: false,
        integer: true,
        range: [1, 4],
        doc: 'Range form: the least number of whole digits shown, padded with zeros (2 shows 5 as 05). The action value is not padded.',
      },
      unit: { kind: 'string', required: false, doc: 'Range form: shown after the value.' },
      value: {
        kind: 'string',
        required: true,
        doc: 'The id of the chosen option, or in the range form the number as plain decimal text inside the range; the component takes a number in the range form and converts it.',
      },
      wrap: {
        kind: 'boolean',
        required: false,
        platforms: ['wearos'],
        doc: 'The values form a cycle, such as minutes or a compass: the Wear OS picker repeats them (repeatItems). False when omitted.',
      },
      onChange: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent once per choice with the chosen option id, or the number as plain decimal text; the registry calls the handler only with an id of an option of the render, or with a number it parsed and snapped to the grid. The component takes a function that receives the option id or a number.',
      },
    },
    differences: {
      watchos:
        "A field with the label and the value; a tap opens SwiftUI's wheel picker in a sheet, with no focus handling and no crown handler of the shell's own, and its confirm button sends the action. The sheet's close button closes it without one. The shell does not read wrap.",
      wearos:
        'A field with the label and the value; a tap opens the picker on a surface of its own, and its confirm button sends the action. Back and the swipe close the surface without one.',
    },
  },
  pickerGroup: {
    summary:
      'Pickers side by side that choose the parts of one value, such as hours, minutes and seconds: at most three pickers, each with its own value and handler.',
    builder: 'pickerGroup',
    component: 'WPickerGroup',
    interactive: false,
    container: true,
    props: {
      label: {
        kind: 'string',
        required: true,
        doc: 'Names the value the pickers choose together: shown above them and read by VoiceOver and TalkBack.',
      },
      separator: {
        kind: 'string',
        required: false,
        pattern: '^[\\s\\S]{1,3}$',
        doc: 'Text drawn between two pickers, 1 to 3 characters, such as a colon.',
      },
      body: {
        kind: 'nodes',
        required: true,
        doc: 'The pickers, from the start edge. Any other node is reported and drawn as unsupported, and a group of more than three pickers is reported and draws its first three and one unsupported placeholder for the rest.',
      },
    },
    differences: {
      watchos:
        "One field with the label and the values; a tap opens the wheels side by side in a sheet, and its confirm button sends one action for each picker whose value changed. The sheet's close button sends none.",
      wearos:
        'One field with the label and the values; a tap opens the pickers together on a surface of their own, the row of pickers centred and the first one selected, and its confirm button sends one action for each picker whose value changed.',
    },
  },
  input: {
    summary:
      "One line of text entered with the system's text input; the handler receives the text once the user confirms it. Not for passwords: there is no secure form.",
    builder: 'input',
    component: 'WInput',
    interactive: true,
    container: false,
    props: {
      value: {
        kind: 'string',
        required: true,
        doc: 'The text the field holds, one line without a line break and at most maxLength long; empty for none.',
      },
      placeholder: {
        kind: 'string',
        required: false,
        doc: 'Shown in a muted colour while the value is empty, and as the prompt of the system input.',
      },
      label: {
        kind: 'string',
        required: false,
        doc: 'Names the value: shown above it and read by VoiceOver and TalkBack. Without it the placeholder names the field.',
      },
      maxLength: {
        kind: 'number',
        required: false,
        integer: true,
        range: [1, 1000],
        doc: 'The most UTF-16 code units (JavaScript string length) the text holds. Neither platform limits its system input, so the confirmed text is cut to it, never inside a character of two units. No limit when omitted.',
      },
      onChange: {
        kind: 'handler',
        required: true,
        doc: 'Handler id sent once per confirm with the confirmed text as the action value, each line break turned into a space and the text cut to maxLength; an empty confirm sends the empty string and a cancelled input sends nothing. The registry applies the same rule before the handler runs. The component takes a function that receives the text.',
      },
    },
    differences: {
      watchos:
        "A field with the label and the value or the placeholder; a tap opens the system's text input (dictation, Scribble, or a keyboard where the watch has one) through SwiftUI's TextFieldLink, with the placeholder as its prompt.",
      wearos:
        "A field with the label and the value or the placeholder; a tap opens the system's remote input (voice, a keyboard, emoji) through RemoteInputIntentHelper, with the label as its title and the placeholder as its hint, each standing in for the other.",
    },
  },
} as const satisfies Record<string, NodeSpec>

export type NodeTypeName = keyof typeof NODE_SPECS

/** Longest `key` a node may carry, in UTF-16 code units (JavaScript string length). */
export const NODE_KEY_MAX_LENGTH = 64

/**
 * Props every body node may carry, described once rather than in each node
 * spec. The screen root does not take them.
 */
export const COMMON_NODE_PROPS = {
  key: {
    kind: 'string',
    required: false,
    pattern: '^[\\s\\S]{1,64}$',
    doc: 'Identity among siblings, stable across renders; 1 to 64 characters, unique within one body. A node without one is identified by its position.',
  },
  dimmed: {
    kind: 'enum',
    required: false,
    values: DIMMED_HINTS,
    doc: 'How the node is drawn while the screen is dimmed, in the same frame as the dimming: `hide` keeps its space and draws nothing, `placeholder` draws `--` in place of the value (text and metric only). Without it the node is drawn as the renderer dims every node.',
  },
} as const satisfies Record<string, PropSpec>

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
    doc: 'Schema version; a shell draws only a payload of its own schema version.',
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
    required: true,
    doc: 'Monotonic id of this render, echoed with each action so JS can route it to the tree that was tapped.',
  },
  depth: {
    kind: 'number',
    required: true,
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
    doc: 'Action value, always a string: for example the selected row id, the new toggle state (true or false), the new number of a slider or stepper as plain decimal text, or the text confirmed in an input.',
  },
  renderId: {
    kind: 'number',
    required: false,
    doc: 'The renderId of the render the action came from, when the shell sent one.',
  },
} as const satisfies Record<string, EnvelopeProp>
