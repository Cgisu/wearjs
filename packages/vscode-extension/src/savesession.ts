/**
 * Saving a session file that the framed dev page hands to the preview panel
 * (`wear-save-file`, relayed by the panel's script): the editor's save dialog,
 * then the workspace file system. The page's name is a suggestion: only its
 * base name reaches the dialog, and the developer chooses the place.
 */
import {
  SAVE_FILE_ACCEPTED_MESSAGE,
  SAVE_FILE_MESSAGE,
  SAVE_FILE_RESULT_MESSAGE,
  SAVE_LIMITS,
} from './webview'

export interface SaveRequest {
  id: string
  name: string
  text: string
}

export type SaveAnswer =
  | { type: typeof SAVE_FILE_ACCEPTED_MESSAGE; id: string }
  | { type: typeof SAVE_FILE_RESULT_MESSAGE; id: string; saved: boolean; message: string }

/** The request in a message of the panel, or undefined for any other message. */
export const saveRequestOf = (message: unknown): SaveRequest | undefined => {
  if (typeof message !== 'object' || message === null) {
    return undefined
  }
  const { type, id, name, text } = message as Record<string, unknown>
  if (
    type !== SAVE_FILE_MESSAGE ||
    typeof id !== 'string' ||
    id === '' ||
    id.length > SAVE_LIMITS.id ||
    typeof name !== 'string' ||
    name.length > SAVE_LIMITS.name ||
    typeof text !== 'string' ||
    text.length > SAVE_LIMITS.text
  ) {
    return undefined
  }
  return { id, name, text }
}

/** The file name the dialog suggests: the base name of the page's name, ending in `.json`. */
export const defaultSaveName = (name: string): string => {
  // Both separators count: a name from the page is never a path.
  const base = name
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '')
    .trim()
  const usable = base === '' || base === '.' || base === '..' ? 'session' : base
  return usable.toLowerCase().endsWith('.json') ? usable : `${usable}.json`
}

/** Whether the text is a JSON object (not an array, a string or a number). */
const isJsonObject = (text: string): boolean => {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  } catch {
    return false
  }
}

export interface SaveDeps<Place> {
  /** Show the save dialog with `defaultName` in `folder` (the project); the chosen place, or undefined when cancelled. */
  chooseTarget(folder: string, defaultName: string): Thenable<Place | undefined>
  write(place: Place, text: string): Thenable<void>
  /** How the line names the place: relative to the workspace when inside it. */
  describe(place: Place): string
}

/**
 * The handler of the preview panels: one dialog at a time across them. It
 * answers through `reply`: first that it took the request, then the result.
 */
export function createSaveHandler<Place>(
  deps: SaveDeps<Place>,
): (message: unknown, reply: (answer: SaveAnswer) => void, folder: string) => Promise<void> {
  let open = false
  return async (message, reply, folder) => {
    const request = saveRequestOf(message)
    if (!request) {
      return
    }
    const { id } = request
    const result = (saved: boolean, line: string): void =>
      reply({ type: SAVE_FILE_RESULT_MESSAGE, id, saved, message: line })
    reply({ type: SAVE_FILE_ACCEPTED_MESSAGE, id })
    if (open) {
      result(false, 'Not saved: a save dialog is already open.')
      return
    }
    if (!isJsonObject(request.text)) {
      result(false, 'Not saved: the file is not a session file (a JSON object).')
      return
    }
    open = true
    try {
      const place = await deps.chooseTarget(folder, defaultSaveName(request.name))
      if (place === undefined) {
        result(false, 'Not saved.')
        return
      }
      await deps.write(place, request.text)
      result(true, `Saved as ${deps.describe(place)}.`)
    } catch (error) {
      result(false, `Not saved: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      open = false
    }
  }
}
