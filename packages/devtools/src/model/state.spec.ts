import {
  diffState,
  editCommand,
  restoreCommand,
  setIn,
  smallestPartial,
  stateCommand,
} from './state'
import { leafInputText, leafKind, parseJsonObject, parseJsonValue, parseLeafInput } from './input'

describe('diffState', () => {
  it('reports added, removed and changed top-level keys', () => {
    const diff = diffState({ a: 1, b: 2, c: 3, same: [1] }, { a: 1, b: 5, d: 4, same: [1] })
    expect(diff.added).toEqual(['d'])
    expect(diff.removed).toEqual(['c'])
    expect(diff.changed).toEqual(['b'])
    expect(diff.unchanged).toBe(2)
    expect(diff.entries).toEqual([
      { key: 'b', status: 'changed', before: 2, after: 5 },
      { key: 'd', status: 'added', after: 4 },
      { key: 'c', status: 'removed', before: 3 },
    ])
  })

  it('treats nested differences as a change of the top-level key', () => {
    const diff = diffState({ a: { x: 1 } }, { a: { x: 2 } })
    expect(diff.changed).toEqual(['a'])
  })

  it('reports nothing for equal states', () => {
    const diff = diffState({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })
    expect(diff.entries).toEqual([])
    expect(diff.unchanged).toBe(1)
  })

  it('treats a missing predecessor, or a state that is not an object, as empty', () => {
    expect(diffState(undefined, { a: 1, b: 2 }).added).toEqual(['a', 'b'])
    expect(diffState({ a: 1 }, 'text').removed).toEqual(['a'])
    expect(diffState(null, [1]).entries).toEqual([])
  })

  it('tells a key set to undefined-like null from a removal', () => {
    expect(diffState({ a: 1 }, { a: null }).changed).toEqual(['a'])
  })
})

describe('setIn', () => {
  it('replaces without mutating and shares the rest', () => {
    const original = { list: [{ id: 1 }, { id: 2 }], other: { keep: true } }
    const next = setIn(original, ['list', '1', 'id'], 9) as typeof original
    expect(next.list).toEqual([{ id: 1 }, { id: 9 }])
    expect(original.list[1].id).toBe(2)
    expect(next.other).toBe(original.other)
    expect(next.list[0]).toBe(original.list[0])
    expect(Array.isArray(next.list)).toBe(true)
  })

  it('creates missing containers and replaces the root for no segments', () => {
    expect(setIn(undefined, ['a', 'b'], 1)).toEqual({ a: { b: 1 } })
    expect(setIn({ a: 1 }, [], 'x')).toBe('x')
  })
})

describe('smallestPartial', () => {
  const state = {
    count: 1,
    profile: { name: 'Ada', prefs: { units: 'km', zones: [1, 2, 3] } },
    tags: ['a', 'b'],
    other: 'untouched',
  }

  it('sends only the key for an edit at depth 1', () => {
    expect(smallestPartial(state, ['count'], 2)).toEqual({ count: 2 })
  })

  it('sends the whole changed top-level key for an edit at depth 2', () => {
    const partial = smallestPartial(state, ['profile', 'name'], 'Grace')
    expect(Object.keys(partial)).toEqual(['profile'])
    expect(partial.profile).toEqual({ name: 'Grace', prefs: state.profile.prefs })
    expect(state.profile.name).toBe('Ada')
  })

  it('handles depth 3 and an edit inside an array', () => {
    expect(smallestPartial(state, ['profile', 'prefs', 'zones', '1'], 20)).toEqual({
      profile: { name: 'Ada', prefs: { units: 'km', zones: [1, 20, 3] } },
    })
    const partial = smallestPartial(state, ['tags', '0'], 'z')
    expect(partial).toEqual({ tags: ['z', 'b'] })
    expect(Array.isArray(partial.tags)).toBe(true)
  })

  it('rejects an empty path', () => {
    expect(() => smallestPartial(state, [], 1)).toThrow()
  })
})

describe('commands', () => {
  it('uses setState for the app and patchStore for a store', () => {
    expect(stateCommand(undefined, { a: 1 })).toEqual({ type: 'setState', partial: { a: 1 } })
    expect(stateCommand('vitals', { hr: 70 })).toEqual({
      type: 'patchStore',
      store: 'vitals',
      partial: { hr: 70 },
    })
  })

  it('builds an edit command from parsed input and refuses invalid input', () => {
    const state = { hr: 62, zone: 'rest' }
    expect(editCommand('vitals', state, ['hr'], parseLeafInput('number', '75'))).toEqual({
      ok: true,
      value: { type: 'patchStore', store: 'vitals', partial: { hr: 75 } },
    })
    const refused = editCommand('vitals', state, ['hr'], parseLeafInput('number', 'fast'))
    expect(refused.ok).toBe(false)
    expect(editCommand(undefined, state, [], parseLeafInput('string', 'x')).ok).toBe(false)
  })

  it('restores a snapshot through the same command and names the keys it keeps', () => {
    const restore = restoreCommand('vitals', { hr: 62 }, { hr: 75, zone: 'rest' })
    expect(restore?.command).toEqual({ type: 'patchStore', store: 'vitals', partial: { hr: 62 } })
    expect(restore?.keptKeys).toEqual(['zone'])
    expect(restoreCommand(undefined, { a: 1 }, { a: 2 })?.command.type).toBe('setState')
    expect(restoreCommand(undefined, 'text', {})).toBeUndefined()
  })
})

describe('leaf input', () => {
  it('knows which values are editable leaves', () => {
    expect(leafKind('a')).toBe('string')
    expect(leafKind(1)).toBe('number')
    expect(leafKind(false)).toBe('boolean')
    expect(leafKind(null)).toBe('null')
    expect(leafKind({})).toBeUndefined()
    expect(leafKind([])).toBeUndefined()
    expect(leafKind(undefined)).toBeUndefined()
    expect(leafInputText('a b')).toBe('a b')
    expect(leafInputText(null)).toBe('null')
    expect(leafInputText(12)).toBe('12')
  })

  it('takes a string as typed, including empty and padded text', () => {
    expect(parseLeafInput('string', '')).toEqual({ ok: true, value: '' })
    expect(parseLeafInput('string', ' a ')).toEqual({ ok: true, value: ' a ' })
  })

  it.each([
    ['12', 12],
    [' -0.5 ', -0.5],
    ['1e3', 1000],
    ['.5', 0.5],
    ['+7', 7],
    ['0', 0],
  ])('accepts the number %p', (text, value) => {
    expect(parseLeafInput('number', text)).toEqual({ ok: true, value })
  })

  it.each(['', ' ', 'abc', '1,5', 'Infinity', 'NaN', '0x10', '1e999', '--1', '1.2.3'])(
    'rejects %p as a number',
    text => {
      expect(parseLeafInput('number', text).ok).toBe(false)
    },
  )

  it('accepts true and false in any case and rejects the rest', () => {
    expect(parseLeafInput('boolean', ' TRUE ')).toEqual({ ok: true, value: true })
    expect(parseLeafInput('boolean', 'false')).toEqual({ ok: true, value: false })
    for (const text of ['', 'yes', '1', 'null']) {
      expect(parseLeafInput('boolean', text).ok).toBe(false)
    }
  })

  it('lets a null leaf become a JSON primitive only', () => {
    expect(parseLeafInput('null', 'null')).toEqual({ ok: true, value: null })
    expect(parseLeafInput('null', '3')).toEqual({ ok: true, value: 3 })
    expect(parseLeafInput('null', '"hi"')).toEqual({ ok: true, value: 'hi' })
    expect(parseLeafInput('null', 'true')).toEqual({ ok: true, value: true })
    expect(parseLeafInput('null', 'hi').ok).toBe(false)
    expect(parseLeafInput('null', '{}').ok).toBe(false)
    expect(parseLeafInput('null', '[1]').ok).toBe(false)
  })
})

describe('JSON form fields', () => {
  it('treats empty text as no value', () => {
    expect(parseJsonValue('  ')).toEqual({ ok: true, value: undefined })
    expect(parseJsonObject('')).toEqual({ ok: true, value: undefined })
  })

  it('parses any JSON value', () => {
    expect(parseJsonValue('{"bpm": 71}')).toEqual({ ok: true, value: { bpm: 71 } })
    expect(parseJsonValue('0')).toEqual({ ok: true, value: 0 })
    expect(parseJsonValue('null')).toEqual({ ok: true, value: null })
  })

  it('reports invalid JSON with a message', () => {
    const result = parseJsonValue('{bpm: 71}')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toMatch(/^Invalid JSON/)
  })

  it('requires an object for params', () => {
    expect(parseJsonObject('{"id":"run"}')).toEqual({ ok: true, value: { id: 'run' } })
    for (const text of ['[1]', '3', '"x"', 'null']) {
      expect(parseJsonObject(text).ok).toBe(false)
    }
    expect(parseJsonObject('{').ok).toBe(false)
  })
})
