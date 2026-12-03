/**
 * Bytes of the UTF-8 encoding of a string. The engines on the watch have no
 * `TextEncoder`, so the runtime and the plugins count limits with this. A
 * surrogate pair is one code point of four bytes; a lone surrogate counts as
 * three, as its replacement character would.
 */
export function utf8Length(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code < 0xdc00 && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next < 0xe000) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}
