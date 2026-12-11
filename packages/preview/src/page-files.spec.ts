import {
  HOST_FILES_MESSAGE,
  SAVE_ACCEPT_LIMIT_MS,
  SAVE_FILE_ACCEPTED_MESSAGE,
  SAVE_FILE_MESSAGE,
  SAVE_FILE_RESULT_MESSAGE,
  SAVE_NO_ANSWER,
  createHostFiles,
} from './page-files'
import type { HostFilesOptions } from './page-files'
import { hostThemeFromMessage } from './page-theme'
import {
  HOST_FILES_MESSAGE as WEBVIEW_FILES,
  SAVE_FILE_ACCEPTED_MESSAGE as WEBVIEW_ACCEPTED,
  SAVE_FILE_MESSAGE as WEBVIEW_SAVE,
  SAVE_FILE_RESULT_MESSAGE as WEBVIEW_RESULT,
} from '../../vscode-extension/src/webview'

const HOST = 'vscode-webview://0abc'
const FILE = { name: 'app-watchos-20261211T101500.wear-session.json', text: '{"format":"x"}' }

/** A parent window that records what the page posts, and timers run by hand. */
const setup = (overrides: Partial<HostFilesOptions> = {}) => {
  const posted: { message: Record<string, unknown>; origin: string }[] = []
  const parent = {
    postMessage: (message: unknown, origin: string) =>
      posted.push({ message: message as Record<string, unknown>, origin }),
  }
  const timers: { callback: () => void; ms: number; cleared: boolean }[] = []
  const files = createHostFiles({
    parent,
    embedded: true,
    setTimer: (callback, ms) => {
      const timer = { callback, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: timer => {
      ;(timer as { cleared: boolean }).cleared = true
    },
    ...overrides,
  })
  const from = (data: unknown, origin = HOST, source: unknown = parent) =>
    files.receive({ data, origin, source })
  const offer = () => from({ type: HOST_FILES_MESSAGE, save: true })
  return { files, parent, posted, timers, from, offer }
}

describe('saving through the host that frames the page', () => {
  it('saves nothing through the host until the host offers it', () => {
    const { files, posted } = setup()
    expect(files.canSave).toBe(false)
    expect(files.save(FILE)).toBeUndefined()
    expect(posted).toEqual([])
  })

  it('takes the offer only in embed mode, from the parent, with a usable origin', () => {
    const outside = setup({ embedded: false })
    expect(outside.offer()).toBe(false)
    expect(outside.files.canSave).toBe(false)

    const framed = setup()
    expect(framed.from({ type: HOST_FILES_MESSAGE, save: true }, HOST, {})).toBe(false)
    for (const origin of ['null', '', '*']) {
      framed.from({ type: HOST_FILES_MESSAGE, save: true }, origin)
    }
    framed.from({ type: HOST_FILES_MESSAGE, save: 'yes' })
    expect(framed.files.canSave).toBe(false)

    const top = setup({ parent: null })
    expect(top.offer()).toBe(false)
    expect(top.files.canSave).toBe(false)
  })

  it('posts the request to the parent, addressed to the origin of the offer, never to every origin', () => {
    const { files, offer, posted } = setup()
    expect(offer()).toBe(true)
    expect(files.canSave).toBe(true)
    void files.save(FILE)
    expect(posted).toEqual([
      { message: { type: SAVE_FILE_MESSAGE, id: 'save-1', ...FILE }, origin: HOST },
    ])
  })

  it('keeps the first host: a later offer from another origin is not followed', () => {
    const { files, offer, from, posted } = setup()
    offer()
    from({ type: HOST_FILES_MESSAGE, save: true }, 'https://elsewhere.example')
    void files.save(FILE)
    expect(posted[0].origin).toBe(HOST)
  })

  it("shows the host's answer as the line", async () => {
    const { files, offer, from } = setup()
    offer()
    const saving = files.save(FILE)
    from({ type: SAVE_FILE_ACCEPTED_MESSAGE, id: 'save-1' })
    from({
      type: SAVE_FILE_RESULT_MESSAGE,
      id: 'save-1',
      saved: true,
      message: 'Saved as sessions/a.json.',
    })
    await expect(saving).resolves.toEqual({ message: 'Saved as sessions/a.json.' })
  })

  it('takes a refusal without an acceptance', async () => {
    const { files, offer, from } = setup()
    offer()
    const saving = files.save(FILE)
    from({ type: SAVE_FILE_RESULT_MESSAGE, id: 'save-1', saved: false })
    await expect(saving).resolves.toEqual({ message: 'Not saved.' })
  })

  it('ignores answers of another origin, another window, or an unknown request', async () => {
    const { files, offer, from } = setup()
    offer()
    const saving = files.save(FILE)
    let settled = false
    void saving?.then(() => {
      settled = true
    })
    const result = { type: SAVE_FILE_RESULT_MESSAGE, id: 'save-1', saved: true, message: 'x' }
    from(result, 'https://elsewhere.example')
    from(result, HOST, {})
    from({ ...result, id: 'save-9' })
    await Promise.resolve()
    expect(settled).toBe(false)
    from({ ...result, message: 'Saved as a.json.' })
    await expect(saving).resolves.toEqual({ message: 'Saved as a.json.' })
  })

  it('resolves as not saved when the host does not accept the request in time', async () => {
    const { files, offer, timers } = setup()
    offer()
    const saving = files.save(FILE)
    expect(timers[0].ms).toBe(SAVE_ACCEPT_LIMIT_MS)
    timers[0].callback()
    await expect(saving).resolves.toEqual({ message: SAVE_NO_ANSWER })
  })

  it('waits as long as the dialog stays open once the host accepted: only its answer ends the request', async () => {
    const { files, offer, from, timers } = setup()
    offer()
    const saving = files.save(FILE)
    let line: unknown
    void saving?.then(value => {
      line = value
    })
    from({ type: SAVE_FILE_ACCEPTED_MESSAGE, id: 'save-1' })
    expect(timers[0].cleared).toBe(true)
    // A timer that fires anyway changes nothing.
    timers[0].callback()
    await Promise.resolve()
    expect(line).toBeUndefined()
    from({ type: SAVE_FILE_RESULT_MESSAGE, id: 'save-1', saved: true, message: 'Saved as b.json.' })
    await expect(saving).resolves.toEqual({ message: 'Saved as b.json.' })
  })

  it('says why when the parent refuses the message', async () => {
    const { files, offer, parent } = setup()
    offer()
    parent.postMessage = () => {
      throw new Error('Invalid target origin')
    }
    await expect(files.save(FILE)).resolves.toEqual({
      message: 'Not saved: Invalid target origin',
    })
  })

  it('passes on messages of other kinds, and the theme reader ignores the offer', () => {
    const { from } = setup()
    expect(from({ type: 'wear-host-theme', theme: 'vscode-dark' })).toBe(false)
    expect(from('text')).toBe(false)
    // A page of an earlier version reads only the theme: the offer is not one.
    expect(hostThemeFromMessage({ type: HOST_FILES_MESSAGE, save: true })).toBeNull()
  })

  it('uses the message names of the editor panel', () => {
    // The relay lives in the editor extension; the two sides share only these names.
    expect(WEBVIEW_FILES).toBe(HOST_FILES_MESSAGE)
    expect(WEBVIEW_SAVE).toBe(SAVE_FILE_MESSAGE)
    expect(WEBVIEW_ACCEPTED).toBe(SAVE_FILE_ACCEPTED_MESSAGE)
    expect(WEBVIEW_RESULT).toBe(SAVE_FILE_RESULT_MESSAGE)
  })
})
