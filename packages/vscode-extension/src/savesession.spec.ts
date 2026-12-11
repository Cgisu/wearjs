import { createSaveHandler, defaultSaveName, saveRequestOf } from './savesession'
import type { SaveAnswer } from './savesession'
import {
  SAVE_FILE_ACCEPTED_MESSAGE,
  SAVE_FILE_MESSAGE,
  SAVE_FILE_RESULT_MESSAGE,
  SAVE_LIMITS,
} from './webview'

const TEXT = JSON.stringify({ format: 'wearjs-session', version: 1, events: [] })
const request = (fields: Record<string, unknown> = {}) => ({
  type: SAVE_FILE_MESSAGE,
  id: 'save-1',
  name: 'app-watchos-20261211T101500.wear-session.json',
  text: TEXT,
  ...fields,
})

/** A dialog answered by the test, and the files written. */
const setup = () => {
  const dialogs: { folder: string; name: string; answer(place: string | undefined): void }[] = []
  const written: { place: string; text: string }[] = []
  let failWrite: Error | undefined
  const handle = createSaveHandler<string>({
    chooseTarget: (folder, name) =>
      new Promise(resolve => dialogs.push({ folder, name, answer: resolve })),
    write: async (place, text) => {
      if (failWrite) throw failWrite
      written.push({ place, text })
    },
    describe: place => `sessions/${place}`,
  })
  const answers: SaveAnswer[] = []
  const save = (message: unknown) => handle(message, answer => answers.push(answer), '/work/app')
  const settle = () => new Promise(resolve => setImmediate(resolve))
  return {
    dialogs,
    written,
    answers,
    save,
    settle,
    failWith: (error: Error) => {
      failWrite = error
    },
  }
}

const result = (id: string, saved: boolean, message: string) => ({
  type: SAVE_FILE_RESULT_MESSAGE,
  id,
  saved,
  message,
})
const accepted = (id: string) => ({ type: SAVE_FILE_ACCEPTED_MESSAGE, id })

describe('the session save requests of the framed page', () => {
  it('accepts, shows the dialog in the project with the base name, writes the text and names the place', async () => {
    const run = setup()
    const done = run.save(request())
    await run.settle()
    expect(run.answers).toEqual([accepted('save-1')])
    expect(run.dialogs.map(({ folder, name }) => ({ folder, name }))).toEqual([
      { folder: '/work/app', name: 'app-watchos-20261211T101500.wear-session.json' },
    ])
    run.dialogs[0].answer('a.wear-session.json')
    await done
    expect(run.written).toEqual([{ place: 'a.wear-session.json', text: TEXT }])
    expect(run.answers[1]).toEqual(result('save-1', true, 'Saved as sessions/a.wear-session.json.'))
  })

  it('writes nothing when the dialog is cancelled', async () => {
    const run = setup()
    const done = run.save(request())
    await run.settle()
    run.dialogs[0].answer(undefined)
    await done
    expect(run.written).toEqual([])
    expect(run.answers).toEqual([accepted('save-1'), result('save-1', false, 'Not saved.')])
  })

  it('takes only the base name of the page name, never a directory', () => {
    expect(defaultSaveName('../../etc/passwd')).toBe('passwd.json')
    expect(defaultSaveName('C:\\Users\\x\\run.wear-session.json')).toBe('run.wear-session.json')
    expect(defaultSaveName('/tmp/a.json')).toBe('a.json')
    expect(defaultSaveName('a/..')).toBe('session.json')
    expect(defaultSaveName('')).toBe('session.json')
    expect(defaultSaveName('bad\u0000:name?')).toBe('badname.json')
  })

  it('refuses text that is not a JSON object, without a dialog', async () => {
    for (const text of ['[1]', '"x"', '4', 'null', '{']) {
      const run = setup()
      await run.save(request({ text }))
      expect(run.dialogs).toEqual([])
      expect(run.answers[1]).toEqual(
        result('save-1', false, 'Not saved: the file is not a session file (a JSON object).'),
      )
    }
  })

  it('refuses a second request while a dialog is open, and takes one again after', async () => {
    const run = setup()
    const first = run.save(request())
    await run.settle()
    await run.save(request({ id: 'save-2' }))
    expect(run.dialogs).toHaveLength(1)
    expect(run.answers).toEqual([
      accepted('save-1'),
      accepted('save-2'),
      result('save-2', false, 'Not saved: a save dialog is already open.'),
    ])
    run.dialogs[0].answer('one.json')
    await first
    const third = run.save(request({ id: 'save-3' }))
    await run.settle()
    expect(run.dialogs).toHaveLength(2)
    run.dialogs[1].answer(undefined)
    await third
  })

  it('says why a write failed', async () => {
    const run = setup()
    run.failWith(new Error('EACCES: permission denied'))
    const done = run.save(request())
    await run.settle()
    run.dialogs[0].answer('x.json')
    await done
    expect(run.answers[1]).toEqual(result('save-1', false, 'Not saved: EACCES: permission denied'))
  })

  it('ignores other messages and requests outside the limits', async () => {
    const run = setup()
    for (const message of [
      undefined,
      'wear-save-file',
      { type: 'open', file: 'x' },
      request({ id: '' }),
      request({ id: 'x'.repeat(SAVE_LIMITS.id + 1) }),
      request({ name: 5 }),
      request({ name: 'n'.repeat(SAVE_LIMITS.name + 1) }),
      request({ text: undefined }),
    ]) {
      await run.save(message)
    }
    expect(run.answers).toEqual([])
    expect(saveRequestOf(request())).toEqual({
      id: 'save-1',
      name: 'app-watchos-20261211T101500.wear-session.json',
      text: TEXT,
    })
  })
})
