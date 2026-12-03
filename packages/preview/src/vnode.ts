/** What activating a node sends back; the payload's `renderId` is added on dispatch. */
export interface PreviewAction {
  handlerId: string
  value?: string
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
