/**
 * The text an input node sends, the same in every renderer (`inputText` in
 * each shell and in the preview, tested with the shared table `inputTexts`
 * of the shell cases). The serializer applies it again before the handler
 * runs, so a handler never receives a line break or more than `maxLength`
 * units.
 *
 * The serializer, which is part of an app's bundle, reads this module, so it
 * imports nothing.
 */

/** The largest `maxLength` of an input node. */
export const INPUT_MAX_LENGTH = 1000

/** A line break: CR LF, LF, CR, the line separator or the paragraph separator. */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/g

/**
 * The confirmed `text` as one line of at most `maxLength` UTF-16 code units:
 * each line break becomes a space, and the text is cut to `maxLength` units,
 * one unit less where the cut would split a character of two units (a
 * surrogate pair). A `maxLength` that is not a whole number of at least 1
 * sets no limit.
 */
export function inputText(text: string, maxLength?: number): string {
  const line = String(text).replace(LINE_BREAK, ' ')
  if (
    typeof maxLength !== 'number' ||
    maxLength !== Math.floor(maxLength) ||
    maxLength < 1 ||
    line.length <= maxLength
  ) {
    return line
  }
  const last = line.charCodeAt(maxLength - 1)
  return line.slice(0, last >= 0xd800 && last <= 0xdbff ? maxLength - 1 : maxLength)
}
