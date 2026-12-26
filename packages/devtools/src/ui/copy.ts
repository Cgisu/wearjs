/**
 * Put text on the clipboard. The clipboard API is refused in some frames (an
 * editor's preview, a browser's own tools), where the older copy command of a
 * selected field still works. Resolves with whether the text was copied.
 */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  try {
    const clipboard = doc.defaultView?.navigator.clipboard
    if (clipboard) {
      await clipboard.writeText(text)
      return true
    }
  } catch {
    // Refused: the way below may still be allowed.
  }
  const before = doc.activeElement
  const field = doc.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.setAttribute('aria-hidden', 'true')
  field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0'
  doc.body.appendChild(field)
  try {
    field.select()
    return doc.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    if (before instanceof HTMLElement) {
      before.focus({ preventScroll: true })
    }
  }
}
