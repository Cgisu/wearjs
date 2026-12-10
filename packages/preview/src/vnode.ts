/** What activating a node sends back; the payload's `renderId` is added on dispatch. */
export interface PreviewAction {
  handlerId: string
  value?: string
}

/**
 * A picker's wheel as the DOM mount drives it. The element shows the previous,
 * the current and the next value in its three children; the mount keeps the
 * index the user turned it to across redraws.
 */
export interface PreviewWheel {
  /** Identifies the wheel across redraws: its payload path, with `surface:` before it on a surface. */
  id: string
  handlerId: string
  /** The value each index sends. */
  values: string[]
  /** The text each index shows. */
  texts: string[]
  /** The payload's value, which is what the wheel shows at rest. */
  payload: string
  /** The index of the payload's value, or undefined when the picker has no such value. */
  index?: number
  /** The values repeat at the ends (the Wear OS picker with `wrap`). */
  wrap: boolean
}

/**
 * The text field of an input node as the DOM mount drives it: Enter confirms
 * the typed text and sends it once, as `inputText` of @wearjs/ui makes it;
 * Escape, or leaving the field, puts the payload's value back without an
 * action. The mount keeps the typed text across redraws while the field has
 * the keyboard.
 */
export interface PreviewEntry {
  /** Identifies the field across redraws: its payload path. */
  id: string
  handlerId: string
  /** The payload's value, which the field shows at rest. */
  payload: string
  maxLength?: number
}

/** A small virtual element: enough to serialize to HTML or to build real DOM. */
export interface PreviewNode {
  tag: string
  attrs: Record<string, string>
  classes: string[]
  text?: string
  children: PreviewNode[]
  action?: PreviewAction
  /**
   * Actions sent when a key is pressed while the element has focus, by
   * `KeyboardEvent.key` (the arrows of a slider or a stepper).
   */
  keys?: Record<string, PreviewAction>
  /** A picker's wheel: the DOM mount turns it and sends its choice (`PreviewWheel`). */
  wheel?: PreviewWheel
  /** An input's text field: the DOM mount sends its confirmed text (`PreviewEntry`). */
  entry?: PreviewEntry
  /** Opens the surface of the picker at this payload path when clicked. */
  opens?: string
  /** Sends the choices of the open surface's wheels and closes it when clicked. */
  confirms?: boolean
  /** Closes the open surface without an action when clicked. */
  closes?: boolean
  /**
   * Location of the source node in the payload (`screen`, `body.0`,
   * `body.3.body.1`, `body.2.items.0`); empty for chrome such as the frame.
   * A node with a `key` is addressed by it instead of its index (`body.k:start`,
   * `body.k:settings.body.k:volume`). Non-empty paths are also emitted as the
   * `data-wear-path` attribute, and an accepted key as `data-wear-key`.
   */
  path: string
}

const VOID_TAGS = new Set(['hr', 'br', 'img', 'input'])

const escapeText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const escapeAttr = (value: string): string =>
  escapeText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Serialize a virtual tree to HTML with text and attribute values escaped. */
export const toHtml = (node: PreviewNode): string => {
  let open = `<${node.tag}`
  if (node.classes.length > 0) {
    open += ` class="${escapeAttr(node.classes.join(' '))}"`
  }
  for (const name of Object.keys(node.attrs)) {
    open += ` ${name}="${escapeAttr(node.attrs[name])}"`
  }
  if (VOID_TAGS.has(node.tag)) {
    return `${open}>`
  }
  const inner =
    (node.text !== undefined ? escapeText(node.text) : '') + node.children.map(toHtml).join('')
  return `${open}>${inner}</${node.tag}>`
}
