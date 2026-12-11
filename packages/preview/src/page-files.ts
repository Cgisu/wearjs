// Saving a session file through the host that frames the page (an editor's
// webview). No DOM access here: the page passes its parent window and the
// message events it receives.
//
// The host says it can save with `wear-host-files`; only then does the page
// hand a file to it, addressed to the origin that message came from. The host
// first accepts a request (`wear-save-file-accepted`) and later answers it
// (`wear-save-file-result`). The time limit covers only the wait for the
// acceptance: once accepted, the host's answer is the only source of the
// line the inspector shows, however long its save dialog stays open.

/** `type` of the message a host posts to the embedded page when it can save files. */
export const HOST_FILES_MESSAGE = 'wear-host-files'
/** `type` of the request the page posts to its host: `{ type, id, name, text }`. */
export const SAVE_FILE_MESSAGE = 'wear-save-file'
/** `type` of the host's message that it took a request: `{ type, id }`. */
export const SAVE_FILE_ACCEPTED_MESSAGE = 'wear-save-file-accepted'
/** `type` of the host's answer to a request: `{ type, id, saved, message }`. */
export const SAVE_FILE_RESULT_MESSAGE = 'wear-save-file-result'

/** How long the page waits for the host to accept a request, in milliseconds. */
export const SAVE_ACCEPT_LIMIT_MS = 10_000

/** The line when the host did not accept a request in time. */
export const SAVE_NO_ANSWER = 'Not saved: the editor did not answer.'

/** The longest answer line the page passes on. */
const MAX_LINE = 500

/** The window the page posts to: its parent. */
export interface HostWindow {
  postMessage(message: unknown, targetOrigin: string): void
}

/** The parts of a `MessageEvent` the channel reads. */
export interface HostMessageEvent {
  data: unknown
  origin: string
  source: unknown
}

export interface HostFilesOptions {
  /** The page's parent window; null when the page is not in a frame. */
  parent: HostWindow | null
  /** Whether the page was served in embed mode; otherwise no host is listened to. */
  embedded: boolean
  acceptLimitMs?: number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

export interface HostFiles {
  /** Whether the host has said it can save files. */
  readonly canSave: boolean
  /**
   * Read a message event of the page's window. True when it was a message of
   * this channel from the parent (taken or ignored), false for any other.
   */
  receive(event: HostMessageEvent): boolean
  /**
   * Hand a file to the host. Resolves with the line to show: the host's
   * answer, or `SAVE_NO_ANSWER` when the host did not accept the request in
   * time. Undefined when the host has not said it can save.
   */
  save(file: { name: string; text: string }): Promise<{ message: string }> | undefined
}

interface Pending {
  accepted: boolean
  timer: unknown
  resolve(line: { message: string }): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** A usable origin to address the host: not empty, not opaque, not a wildcard. */
const isAddressable = (origin: unknown): origin is string =>
  typeof origin === 'string' && origin !== '' && origin !== 'null' && origin !== '*'

const lineOf = (data: Record<string, unknown>): string => {
  if (typeof data.message === 'string' && data.message.trim() !== '') {
    return data.message.slice(0, MAX_LINE)
  }
  return data.saved === true ? 'Saved.' : 'Not saved.'
}

export function createHostFiles(options: HostFilesOptions): HostFiles {
  const limit = options.acceptLimitMs ?? SAVE_ACCEPT_LIMIT_MS
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms))
  const clearTimer =
    options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>))
  const { parent } = options
  let hostOrigin: string | undefined
  let next = 0
  const pending = new Map<string, Pending>()

  const finish = (id: string, line: { message: string }): void => {
    const entry = pending.get(id)
    if (!entry) {
      return
    }
    pending.delete(id)
    if (!entry.accepted) {
      clearTimer(entry.timer)
    }
    entry.resolve(line)
  }

  return {
    get canSave() {
      return hostOrigin !== undefined
    },
    receive(event) {
      if (!options.embedded || parent === null || event.source !== parent) {
        return false
      }
      const data = event.data
      if (!isRecord(data)) {
        return false
      }
      if (data.type === HOST_FILES_MESSAGE) {
        // The first host to offer keeps the channel: a later offer from
        // another origin (the parent navigated) is not followed.
        if (data.save === true && isAddressable(event.origin) && hostOrigin === undefined) {
          hostOrigin = event.origin
        }
        return true
      }
      if (data.type !== SAVE_FILE_ACCEPTED_MESSAGE && data.type !== SAVE_FILE_RESULT_MESSAGE) {
        return false
      }
      // Answers count only from the origin the page hands its files to.
      if (event.origin !== hostOrigin || typeof data.id !== 'string') {
        return true
      }
      const entry = pending.get(data.id)
      if (!entry) {
        return true
      }
      if (data.type === SAVE_FILE_ACCEPTED_MESSAGE) {
        if (!entry.accepted) {
          entry.accepted = true
          clearTimer(entry.timer)
        }
        return true
      }
      finish(data.id, { message: lineOf(data) })
      return true
    },
    save(file) {
      if (hostOrigin === undefined || parent === null) {
        return undefined
      }
      const target = hostOrigin
      next += 1
      const id = `save-${next}`
      return new Promise(resolve => {
        const entry: Pending = {
          accepted: false,
          timer: undefined,
          resolve,
        }
        pending.set(id, entry)
        entry.timer = setTimer(() => {
          if (pending.get(id) === entry && !entry.accepted) {
            finish(id, { message: SAVE_NO_ANSWER })
          }
        }, limit)
        try {
          parent.postMessage(
            { type: SAVE_FILE_MESSAGE, id, name: file.name, text: file.text },
            target,
          )
        } catch (error) {
          finish(id, {
            message: `Not saved: ${error instanceof Error ? error.message : String(error)}`,
          })
        }
      })
    },
  }
}
