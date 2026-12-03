import { applyEdits, parseJsonc, removeValueEdits, setValueEdits, valueOf } from './jsonedit'

/** Apply the edits of `setValueEdits`, failing the test when it refuses. */
const set = (text: string, path: string[], value: boolean): string => {
  const result = setValueEdits(text, path, value)
  if (!result.ok) {
    throw new Error(result.reason)
  }
  return applyEdits(text, result.edits)
}

/** The text without comments must be JSON with the value set. */
const parsed = (text: string): unknown => {
  const root = parseJsonc(text)
  if (!root) {
    throw new Error(`not JSON with comments:\n${text}`)
  }
  return valueOf(root)
}

describe('parseJsonc', () => {
  it('reads JSON with comments, trailing commas and a byte order mark', () => {
    const text = '﻿{\n  // a comment\n  "a": [1, 2,],\n  /* b */ "b": { "c": "x" },\n}\n'
    expect(parsed(text)).toEqual({ a: [1, 2], b: { c: 'x' } })
  })

  it('returns undefined for text that is not JSON', () => {
    for (const text of ['', '{', '{"a" 1}', '{"a": tru}', '{} {}', '{"a": 1 /* open']) {
      expect(parseJsonc(text)).toBeUndefined()
    }
  })

  it('keeps the last of two equal keys, as JSON.parse does', () => {
    expect(parsed('{"a": 1, "a": 2}')).toEqual(JSON.parse('{"a": 1, "a": 2}'))
  })
})

describe('setValueEdits', () => {
  it('replaces an existing value and nothing else', () => {
    const text = '{\n  "appId": "com.example.a",\n  "capabilities": { "health": false }\n}\n'
    expect(set(text, ['capabilities', 'health'], true)).toBe(
      '{\n  "appId": "com.example.a",\n  "capabilities": { "health": true }\n}\n',
    )
  })

  it('adds a key at the end of a multi-line object, with its indentation', () => {
    const text = [
      '{',
      '    "appId": "com.example.a",',
      '    "capabilities": {',
      '        "haptics": true',
      '    }',
      '}',
      '',
    ].join('\n')
    expect(set(text, ['capabilities', 'push'], true)).toBe(
      [
        '{',
        '    "appId": "com.example.a",',
        '    "capabilities": {',
        '        "haptics": true,',
        '        "push": true',
        '    }',
        '}',
        '',
      ].join('\n'),
    )
  })

  it('keeps a comment after the last value on its line', () => {
    const text = '{\n  "capabilities": {\n    "health": true // heart rate\n  }\n}\n'
    const result = set(text, ['capabilities', 'speech'], true)
    expect(result).toBe(
      '{\n  "capabilities": {\n    "health": true, // heart rate\n    "speech": true\n  }\n}\n',
    )
    expect(parsed(result)).toEqual({ capabilities: { health: true, speech: true } })
  })

  it('keeps a trailing comma and block comments', () => {
    const text = '{\n  "capabilities": {\n    /* on */ "health": true,\n    /* end */\n  },\n}'
    const result = set(text, ['capabilities', 'speech'], false)
    expect(result).toBe(
      '{\n  "capabilities": {\n    /* on */ "health": true,\n    /* end */\n    "speech": false\n  },\n}',
    )
    expect(parsed(result)).toEqual({ capabilities: { health: true, speech: false } })
  })

  it('adds to a one-line object on the same line', () => {
    expect(set('{"capabilities":{"health":true}}', ['capabilities', 'speech'], true)).toBe(
      '{"capabilities":{"health":true, "speech": true}}',
    )
    expect(set('{ "capabilities": { "health": true, } }', ['capabilities', 'speech'], true)).toBe(
      '{ "capabilities": { "health": true, "speech": true } }',
    )
  })

  it('fills an empty object', () => {
    expect(set('{\n  "capabilities": {}\n}\n', ['capabilities', 'push'], true)).toBe(
      '{\n  "capabilities": {\n    "push": true\n  }\n}\n',
    )
    expect(set('{"capabilities": {}}', ['capabilities', 'push'], true)).toBe(
      '{"capabilities": { "push": true }}',
    )
    const commented = set(
      '{\n  "capabilities": {\n    // none yet\n  }\n}',
      ['capabilities', 'push'],
      true,
    )
    expect(commented).toBe('{\n  "capabilities": {\n    // none yet\n    "push": true\n  }\n}')
  })

  it('creates the capabilities object when it is missing', () => {
    const text = '{\n  "appId": "com.example.a",\n  "appName": "A"\n}\n'
    expect(set(text, ['capabilities', 'location'], true)).toBe(
      '{\n  "appId": "com.example.a",\n  "appName": "A",\n  "capabilities": {\n    "location": true\n  }\n}\n',
    )
    expect(set('{"appId": "a.b"}', ['capabilities', 'location'], true)).toBe(
      '{"appId": "a.b", "capabilities": { "location": true }}',
    )
    expect(set('{}', ['capabilities', 'location'], true)).toBe(
      '{ "capabilities": { "location": true } }',
    )
  })

  it('keeps CRLF line endings and tab indentation', () => {
    const text =
      '{\r\n\t"appId": "a.b",\r\n\t"capabilities": {\r\n\t\t"health": true\r\n\t}\r\n}\r\n'
    expect(set(text, ['capabilities', 'speech'], true)).toBe(
      '{\r\n\t"appId": "a.b",\r\n\t"capabilities": {\r\n\t\t"health": true,\r\n\t\t"speech": true\r\n\t}\r\n}\r\n',
    )
    const created = set('{\r\n\t"appId": "a.b"\r\n}', ['capabilities', 'speech'], true)
    expect(created).toBe(
      '{\r\n\t"appId": "a.b",\r\n\t"capabilities": {\r\n\t\t"speech": true\r\n\t}\r\n}',
    )
  })

  it('keeps a byte order mark', () => {
    const result = set('﻿{"capabilities": {"health": false}}', ['capabilities', 'health'], true)
    expect(result).toBe('﻿{"capabilities": {"health": true}}')
  })

  it('changes the last of two equal keys, the one the CLI reads', () => {
    expect(
      set('{"capabilities": {"health": false, "health": false}}', ['capabilities', 'health'], true),
    ).toBe('{"capabilities": {"health": false, "health": true}}')
  })

  it('handles odd spacing around keys and values', () => {
    const text = '{   "capabilities"   :{"health"  :   false   }   }'
    expect(parsed(set(text, ['capabilities', 'health'], true))).toEqual({
      capabilities: { health: true },
    })
    expect(parsed(set(text, ['capabilities', 'speech'], true))).toEqual({
      capabilities: { health: false, speech: true },
    })
  })

  it('refuses text that is not an object, and a path through a value that is not one', () => {
    expect(setValueEdits('{"capabilities": true}', ['capabilities', 'health'], true)).toEqual({
      ok: false,
      reason: '"capabilities" in wear.config.json is not an object.',
    })
    expect(setValueEdits('[1]', ['capabilities', 'health'], true)).toEqual({
      ok: false,
      reason: 'wear.config.json does not hold a JSON object.',
    })
    expect(setValueEdits('{"capabilities": {', ['capabilities', 'health'], true)).toEqual({
      ok: false,
      reason: 'wear.config.json is not valid JSON.',
    })
  })

  it('gives text that JSON.parse reads when the input had no comments', () => {
    const inputs = [
      '{}',
      '{"appId":"a.b"}',
      '{\n  "capabilities": {}\n}',
      '{\n  "capabilities": {\n    "health": true\n  },\n  "network": { "allow": [] }\n}',
    ]
    for (const input of inputs) {
      for (const value of [true, false]) {
        const output = set(input, ['capabilities', 'health'], value)
        expect(JSON.parse(output).capabilities.health).toBe(value)
      }
    }
  })
})

describe('setValueEdits with other values', () => {
  it('writes strings, numbers, null and objects as JSON, and refuses what JSON cannot hold', () => {
    const text = '{\n  "watchos": {}\n}\n'
    const result = setValueEdits(text, ['watchos', 'motionUsageDescription'], 'Says "why".')
    expect(result.ok && applyEdits(text, result.edits)).toBe(
      '{\n  "watchos": {\n    "motionUsageDescription": "Says \\"why\\"."\n  }\n}\n',
    )
    const object = setValueEdits('{}', ['a'], { b: [1, null] })
    expect(object.ok && parsed(applyEdits('{}', object.edits))).toEqual({ a: { b: [1, null] } })
    for (const value of [undefined, () => 1, Number.NaN]) {
      expect(setValueEdits('{}', ['a'], value).ok).toBe(false)
    }
  })
})

describe('removeValueEdits', () => {
  const remove = (text: string, path: string[]): string => {
    const result = removeValueEdits(text, path)
    if (!result.ok) {
      throw new Error(result.reason)
    }
    return applyEdits(text, result.edits)
  }

  it('removes a property and its line, keeping the others as they were', () => {
    const text =
      '{\n  "capabilities": {\n    "push": true,\n    "notifications": false, // off\n    "health": true\n  }\n}\n'
    expect(remove(text, ['capabilities', 'notifications'])).toBe(
      '{\n  "capabilities": {\n    "push": true,\n    "health": true\n  }\n}\n',
    )
  })

  it('removes the last property with the comma before it, keeping that comment', () => {
    const text = '{\n  "a": 1, // one\n  "b": 2\n}\n'
    expect(remove(text, ['b'])).toBe('{\n  "a": 1 // one\n}\n')
    expect(remove('{\n  "a": 1,\n  "b": 2,\n}\n', ['b'])).toBe('{\n  "a": 1\n}\n')
  })

  it('removes the only property, and works on one line and with CRLF', () => {
    expect(remove('{\n  "a": 1\n}\n', ['a'])).toBe('{\n}\n')
    expect(remove('{"a": 1, "b": 2, "c": 3}', ['b'])).toBe('{"a": 1, "c": 3}')
    expect(parsed(remove('{"a": 1, "b": 2}', ['b']))).toEqual({ a: 1 })
    expect(remove('{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n', ['b'])).toBe('{\r\n  "a": 1\r\n}\r\n')
  })

  it('needs no edit for a key that is not there', () => {
    expect(removeValueEdits('{"a": {}}', ['a', 'b'])).toEqual({ ok: true, edits: [] })
    expect(removeValueEdits('{"a": {}}', ['x', 'b'])).toEqual({ ok: true, edits: [] })
  })

  it('refuses a path through a value that is not an object, a repeated key, and text that is not JSON', () => {
    expect(removeValueEdits('{"a": 1}', ['a', 'b']).ok).toBe(false)
    expect(removeValueEdits('{"a": 1, "a": 2}', ['a']).ok).toBe(false)
    expect(removeValueEdits('{', ['a']).ok).toBe(false)
    expect(removeValueEdits('[]', ['a']).ok).toBe(false)
  })
})

describe('applyEdits', () => {
  it('applies inserts at one offset in the given order', () => {
    expect(
      applyEdits('ab', [
        { offset: 1, length: 0, text: 'x' },
        { offset: 1, length: 0, text: 'y' },
      ]),
    ).toBe('axyb')
  })
})
