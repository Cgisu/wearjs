import { createSession } from './session'
import { parseStack } from './format'
import {
  describeFrame,
  framePositions,
  groupFrames,
  isLibraryFrame,
  isUnmappedFrame,
  openTarget,
  pendingFrames,
  summaryFrame,
  unmappedMessage,
  UNMAPPED_DEVICE_FRAME_MESSAGE,
  UNMAPPED_FRAME_MESSAGE,
} from './frames'
import type { ResolvedFrame, StackFrame } from './types'

const URL = 'http://127.0.0.1:5180/__wear/app.js'

const project = (file: string, line: number, column: number, name?: string): ResolvedFrame => ({
  file,
  line,
  column,
  inProject: true,
  ...(name === undefined ? {} : { name }),
})
const library = (file: string): ResolvedFrame => ({ file, line: 1, column: 1, inProject: false })

describe('parseStack formats', () => {
  it('reads the Chromium form with and without a function name', () => {
    expect(
      parseStack(
        [
          'TypeError: x is not a function',
          `    at onTap (${URL}:12:5)`,
          `    at async run (${URL}:7:1)`,
          `    at new Widget (${URL}:3:9)`,
          `    at Object.handler [as onChange] (${URL}:20:4)`,
          `    at ${URL}:30:2`,
          '    at new Promise (<anonymous>)',
        ].join('\n'),
        'TypeError: x is not a function',
      ),
    ).toEqual([
      { text: `at onTap (${URL}:12:5)`, file: URL, line: 12, column: 5, fn: 'onTap' },
      { text: `at async run (${URL}:7:1)`, file: URL, line: 7, column: 1, fn: 'run' },
      { text: `at new Widget (${URL}:3:9)`, file: URL, line: 3, column: 9, fn: 'new Widget' },
      {
        text: `at Object.handler [as onChange] (${URL}:20:4)`,
        file: URL,
        line: 20,
        column: 4,
        fn: 'Object.handler [as onChange]',
      },
      { text: `at ${URL}:30:2`, file: URL, line: 30, column: 2 },
      { text: 'at new Promise (<anonymous>)' },
    ])
  })

  it('reads the WebKit and Gecko form', () => {
    expect(
      parseStack(
        [
          `onTap@${URL}:12:5`,
          `@${URL}:30:2`,
          `render/<@${URL}:8:3`,
          'global code@',
          '[native code]',
        ].join('\n'),
      ),
    ).toEqual([
      { text: `onTap@${URL}:12:5`, file: URL, line: 12, column: 5, fn: 'onTap' },
      { text: `@${URL}:30:2`, file: URL, line: 30, column: 2 },
      { text: `render/<@${URL}:8:3`, file: URL, line: 8, column: 3, fn: 'render/<' },
      { text: 'global code@' },
      { text: '[native code]' },
    ])
  })

  it('reads QuickJS frames with a line and a column, the Wear OS asset path included', () => {
    expect(
      parseStack(
        [
          'TypeError: cannot read property of undefined',
          '    at onTap (app/app.js:12:5)',
          '    at <anonymous> (app/app.js:3:1)',
          '    at call (native)',
        ].join('\n'),
        'TypeError: cannot read property of undefined',
      ),
    ).toEqual([
      { text: 'at onTap (app/app.js:12:5)', file: 'app/app.js', line: 12, column: 5, fn: 'onTap' },
      { text: 'at <anonymous> (app/app.js:3:1)', file: 'app/app.js', line: 3, column: 1 },
      { text: 'at call (native)' },
    ])
  })

  it('keeps plain paths and a line without a column', () => {
    expect(parseStack('at run (/srv/app.js:3)\nat C:\\app\\a.js:4:1')).toEqual([
      { text: 'at run (/srv/app.js:3)', file: '/srv/app.js', line: 3, fn: 'run' },
      { text: 'at C:\\app\\a.js:4:1', file: 'C:\\app\\a.js', line: 4, column: 1 },
    ])
  })
})

describe('frames after they are mapped', () => {
  const frames = (): StackFrame[] => [
    {
      text: 'a',
      file: URL,
      line: 1,
      column: 1,
      fn: 'press',
      resolved: library('@wearjs/ui/dist/x.js'),
    },
    {
      text: 'b',
      file: URL,
      line: 2,
      column: 1,
      fn: 'onTap',
      resolved: project('app/app.js', 12, 5),
    },
    { text: 'c', file: URL, line: 3, column: 1, resolved: project('app/store.js', 4, 2, 'set') },
    { text: 'd', file: URL, line: 4, column: 1, resolved: null },
    { text: 'at native' },
  ]

  it('splits the project frames from the library frames and keeps the order', () => {
    const groups = groupFrames(frames())
    expect(groups.shown.map(frame => frame.text)).toEqual(['b', 'c', 'd'])
    expect(groups.library.map(frame => frame.text)).toEqual(['a', 'at native'])
  })

  it('shows every frame while nothing has been mapped', () => {
    const raw = parseStack(`at f (${URL}:1:1)\nat g (${URL}:2:2)\nat native`)
    expect(groupFrames(raw)).toEqual({ shown: raw, library: [] })
  })

  it('picks the first project frame for the summary line', () => {
    expect(summaryFrame(frames())?.text).toBe('b')
    expect(summaryFrame(frames().slice(0, 1))).toBeUndefined()
    expect(summaryFrame([])).toBeUndefined()
  })

  it('describes a mapped frame with its function name, or the map name, or just the place', () => {
    const [a, b, c, d] = frames()
    expect(describeFrame(b)).toBe('onTap (app/app.js:12:5)')
    expect(describeFrame(c)).toBe('set (app/store.js:4:2)')
    expect(describeFrame({ ...a, fn: undefined })).toBe('@wearjs/ui/dist/x.js:1:1')
    expect(describeFrame(d)).toBe('d')
  })

  it('classifies library frames', () => {
    const [a, b, , d, e] = frames()
    expect([a, b, d, e].map(isLibraryFrame)).toEqual([true, false, false, true])
  })

  it('opens a project frame at its mapped place and nothing else of a served script', () => {
    const [a, b, , d] = frames()
    expect(openTarget(b)).toEqual(project('app/app.js', 12, 5))
    expect(openTarget(a)).toBeUndefined()
    expect(openTarget(d)).toBeUndefined()
    expect(openTarget({ text: 'x', file: URL, line: 1, column: 1 })).toBeUndefined()
    // A file the host named itself is opened as before.
    expect(openTarget({ text: 'x', file: 'main.js', line: 3, column: 4 })).toMatchObject({
      file: 'main.js',
      line: 3,
      column: 4,
    })
    expect(openTarget({ text: 'at native' })).toBeUndefined()
  })

  it('asks only about frames that have a script URL, a place and no answer yet', () => {
    const stack: StackFrame[] = [
      { text: 'a', file: URL, line: 1, column: 2 },
      { text: 'b', file: 'main.js', line: 1, column: 2 },
      { text: 'c', file: URL, line: 1 },
      { text: 'd', file: URL, line: 5, column: 6, resolved: null },
    ]
    expect(pendingFrames(stack)).toBe(true)
    expect(framePositions(stack)).toEqual([{ file: URL, line: 1, column: 2 }, null, null, null])
    expect(pendingFrames(stack.slice(1))).toBe(false)
  })
})

describe('the console entry after its frames are resolved', () => {
  const push = (session: ReturnType<typeof createSession>, message: string, at = 1): void =>
    session.push({
      type: 'error',
      context: 'handler',
      name: 'TypeError',
      message,
      stack: `TypeError: ${message}\n    at onTap (${URL}:12:5)\n    at run (${URL}:3:1)`,
      at,
    })

  it('keeps the entry and its text, and carries the mapped frames', () => {
    const session = createSession()
    push(session, 'boom')
    const [entry] = session.snapshot.console.entries
    expect(pendingFrames(entry.stack)).toBe(true)
    const seen: number[] = []
    session.subscribe(snapshot => seen.push(snapshot.version))
    session.resolveStack(entry.id, entry.stack, [
      project('app/app.js', 12, 5),
      library('@wearjs/core/x.js'),
    ])
    const [after] = session.snapshot.console.entries
    expect(after).toMatchObject({ id: entry.id, text: 'TypeError: boom', count: 1 })
    expect(summaryFrame(after.stack)).toMatchObject({ fn: 'onTap' })
    expect(describeFrame(after.stack[0])).toBe('onTap (app/app.js:12:5)')
    expect(after.stack[1].resolved?.inProject).toBe(false)
    expect(pendingFrames(after.stack)).toBe(false)
    expect(seen).toHaveLength(1)
    expect(session.snapshot.console.errors).toBe(1)
  })

  it('records no answer as null, and leaves a frame that was not asked about alone', () => {
    const session = createSession()
    push(session, 'boom')
    const [entry] = session.snapshot.console.entries
    session.resolveStack(entry.id, entry.stack, [null, undefined])
    const [after] = session.snapshot.console.entries
    expect(after.stack[0].resolved).toBeNull()
    expect(after.stack[1].resolved).toBeUndefined()
  })

  it('ignores an answer for an entry that was cleared, replaced or is shaped differently', () => {
    const session = createSession()
    push(session, 'boom')
    const [entry] = session.snapshot.console.entries
    session.resolveStack(entry.id, entry.stack, [null])
    expect(session.snapshot.console.entries[0].stack[0].resolved).toBeUndefined()
    session.resolveStack(entry.id, [...entry.stack], [null, null])
    expect(session.snapshot.console.entries[0].stack[0].resolved).toBeUndefined()
    session.clear('console')
    const version = session.snapshot.version
    session.resolveStack(entry.id, entry.stack, [null, null])
    expect(session.snapshot.version).toBe(version)
  })

  it('still collapses a repeat of a resolved entry', () => {
    const session = createSession()
    push(session, 'boom')
    const [entry] = session.snapshot.console.entries
    session.resolveStack(entry.id, entry.stack, [project('app/app.js', 12, 5), null])
    push(session, 'boom', 2)
    expect(session.snapshot.console.entries).toHaveLength(1)
    expect(session.snapshot.console.entries[0]).toMatchObject({ count: 2, lastAt: 2 })
    expect(summaryFrame(session.snapshot.console.entries[0].stack)).toBeDefined()
  })
})

// The text two engines printed for one script, exactly as the probes measured it:
// QuickJS (watchOS) gives lines and columns, Rhino (Wear OS) lines only.
const QUICKJS = [
  '    at f (app.js:10:20)',
  '    at helper (app.js:12:3)',
  '    at inner (app.js:4:7)',
  '    at run (app.js:3:5)',
  '    at trap (app.js:16:14)',
  '    at <eval> (app.js:22:5)',
  '',
].join('\n')
const QUICKJS_NATIVE = [
  '    at <anonymous> (app.js:2:62)',
  '    at <anonymous> (app.js:2:25)',
  '    at map (native)',
  '    at <eval> (app.js:2:10)',
  '',
].join('\n')
const RHINO = [
  '\tat app.js:10',
  '\tat app.js:12 (helper)',
  '\tat app.js:4 (inner)',
  '\tat app.js:3',
  '\tat app.js:16 (trap)',
  '\tat app.js:22',
  '',
].join('\n')

describe('the stacks of the watch engines', () => {
  it('reads QuickJS frames with a column, dropping the names it gives to anonymous and top-level code', () => {
    expect(parseStack(QUICKJS)).toEqual([
      { text: 'at f (app.js:10:20)', file: 'app.js', line: 10, column: 20, fn: 'f' },
      { text: 'at helper (app.js:12:3)', file: 'app.js', line: 12, column: 3, fn: 'helper' },
      { text: 'at inner (app.js:4:7)', file: 'app.js', line: 4, column: 7, fn: 'inner' },
      { text: 'at run (app.js:3:5)', file: 'app.js', line: 3, column: 5, fn: 'run' },
      { text: 'at trap (app.js:16:14)', file: 'app.js', line: 16, column: 14, fn: 'trap' },
      { text: 'at <eval> (app.js:22:5)', file: 'app.js', line: 22, column: 5 },
    ])
  })

  it('keeps a native QuickJS frame as text, without a place', () => {
    expect(parseStack(QUICKJS_NATIVE)).toEqual([
      { text: 'at <anonymous> (app.js:2:62)', file: 'app.js', line: 2, column: 62 },
      { text: 'at <anonymous> (app.js:2:25)', file: 'app.js', line: 2, column: 25 },
      { text: 'at map (native)' },
      { text: 'at <eval> (app.js:2:10)', file: 'app.js', line: 2, column: 10 },
    ])
  })

  it('reads Rhino frames: a line without a column and the name after the place', () => {
    expect(parseStack(RHINO)).toEqual([
      { text: 'at app.js:10', file: 'app.js', line: 10 },
      { text: 'at app.js:12 (helper)', file: 'app.js', line: 12, fn: 'helper' },
      { text: 'at app.js:4 (inner)', file: 'app.js', line: 4, fn: 'inner' },
      { text: 'at app.js:3', file: 'app.js', line: 3 },
      { text: 'at app.js:16 (trap)', file: 'app.js', line: 16, fn: 'trap' },
      { text: 'at app.js:22', file: 'app.js', line: 22 },
    ])
    expect(parseStack('\tat app/app.js:7 (go)')).toEqual([
      { text: 'at app/app.js:7 (go)', file: 'app/app.js', line: 7, fn: 'go' },
    ])
  })

  it('asks a host about the frames of the app script, with or without a column', () => {
    expect(framePositions(parseStack(QUICKJS_NATIVE))).toEqual([
      { file: 'app.js', line: 2, column: 62 },
      { file: 'app.js', line: 2, column: 25 },
      null,
      { file: 'app.js', line: 2, column: 10 },
    ])
    expect(framePositions(parseStack(RHINO))[1]).toEqual({ file: 'app.js', line: 12 })
    expect(pendingFrames(parseStack(RHINO))).toBe(true)
    // Another script of the device is not the bundle.
    expect(pendingFrames(parseStack('at poll (devchannel.js:3:4)'))).toBe(false)
  })

  it('does not offer to open an unresolved frame of the app script, and says why a null answer is null', () => {
    const [frame] = parseStack('at f (app.js:10:20)')
    expect(openTarget(frame)).toBeUndefined()
    const unmapped = { ...frame, resolved: null }
    expect(isUnmappedFrame(unmapped)).toBe(true)
    expect(unmappedMessage(unmapped)).toBe(UNMAPPED_DEVICE_FRAME_MESSAGE)
    expect(unmappedMessage({ text: 'x', file: URL, line: 1, column: 1, resolved: null })).toBe(
      UNMAPPED_FRAME_MESSAGE,
    )
  })

  it('shows a mapped frame without a column as file and line', () => {
    const [frame] = parseStack(RHINO)
    const mapped: StackFrame = {
      ...frame,
      fn: 'helper',
      resolved: { file: 'app/app.js', line: 12, inProject: true },
    }
    expect(describeFrame(mapped)).toBe('helper (app/app.js:12)')
    expect(openTarget(mapped)).toEqual({ file: 'app/app.js', line: 12, inProject: true })
  })

  it('maps the console entry of a device error, groups the library frames and summarizes in the source', () => {
    const session = createSession()
    session.push({
      type: 'error',
      at: 1,
      context: 'handler',
      name: 'Error',
      message: 'boom',
      stack: RHINO,
    })
    const [entry] = session.snapshot.console.entries
    expect(entry.text).toBe('Error: boom')
    expect(pendingFrames(entry.stack)).toBe(true)
    const answers = [
      { file: 'app/app.js', line: 12, inProject: true },
      { file: 'app/app.js', line: 30, inProject: true },
      { file: '@wearjs/core/dist/index.js', line: 1, inProject: false },
      null,
      { file: 'app/app.js', line: 40, inProject: true },
      null,
    ]
    session.resolveStack(entry.id, entry.stack, answers)
    const [after] = session.snapshot.console.entries
    expect(pendingFrames(after.stack)).toBe(false)
    expect(summaryFrame(after.stack)).toMatchObject({ resolved: { line: 12 } })
    expect(describeFrame(after.stack[1])).toBe('helper (app/app.js:30)')
    const groups = groupFrames(after.stack)
    expect(groups.library.map(frame => frame.resolved?.file)).toEqual([
      '@wearjs/core/dist/index.js',
    ])
    // A frame the host could not place stays visible next to the developer's own.
    expect(groups.shown).toHaveLength(5)
    expect(openTarget(after.stack[0])).toEqual({ file: 'app/app.js', line: 12, inProject: true })
  })
})
