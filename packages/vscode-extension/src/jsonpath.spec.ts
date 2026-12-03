import { firstLineRange, isJson, locateKeyPath } from './jsonpath'
import type { TextRange } from './jsonpath'

const range = (line: number, from: number, to: number, endLine = line): TextRange => ({
  start: { line, character: from },
  end: { line: endLine, character: to },
})

/** The text a range covers, for readable expectations. */
const cut = (text: string, found: TextRange): string => {
  const lines = text.split(/\r\n|\n|\r/)
  if (found.start.line !== found.end.line) {
    return 'multi-line'
  }
  return lines[found.start.line].slice(found.start.character, found.end.character)
}

const CONFIG = `{
  "appId": "com.example.app",
  "watchos": { "teamId": "ABCDE12345" },
  "capabilities": {
    "sessions": true
  },
  "network": { "allow": ["api.example.com", "*.com"] }
}
`

describe('locateKeyPath', () => {
  it('finds the key of a nested property', () => {
    expect(locateKeyPath(CONFIG, ['capabilities', 'sessions'])).toEqual(range(4, 4, 14))
    expect(cut(CONFIG, locateKeyPath(CONFIG, ['watchos', 'teamId']))).toBe('"teamId"')
    expect(cut(CONFIG, locateKeyPath(CONFIG, ['appId']))).toBe('"appId"')
  })

  it('finds an array element by index', () => {
    expect(cut(CONFIG, locateKeyPath(CONFIG, ['network', 'allow', 1]))).toBe('"*.com"')
    expect(cut(CONFIG, locateKeyPath(CONFIG, ['network', 'allow']))).toBe('"allow"')
  })

  it('falls back to the first line when the key is not in the file', () => {
    expect(locateKeyPath(CONFIG, ['watchos', 'bundleId'])).toEqual(range(0, 0, 1))
    expect(locateKeyPath(CONFIG, ['network', 'allow', 7])).toEqual(range(0, 0, 1))
    expect(locateKeyPath(CONFIG, ['appId', 'deeper'])).toEqual(range(0, 0, 1))
    expect(locateKeyPath(CONFIG, ['icon'])).toEqual(range(0, 0, 1))
    expect(locateKeyPath(CONFIG, [])).toEqual(range(0, 0, 1))
    expect(locateKeyPath('{ "a": 1 }', ['b'])).toEqual(range(0, 0, 10))
  })

  it('does not take a key name that is inside a string value', () => {
    const text = '{\n  "appName": "sessions teamId",\n  "teamId": 1\n}'
    expect(locateKeyPath(text, ['teamId'])).toEqual(range(2, 2, 10))
    expect(locateKeyPath('{ "a": "\\"b\\": 1" }', ['b'])).toEqual(range(0, 0, 19))
  })

  it('reads escaped key names', () => {
    const text = '{ "\\u0074eamId": 1, "a\\"b": 2 }'
    expect(cut(text, locateKeyPath(text, ['teamId']))).toBe('"\\u0074eamId"')
    expect(cut(text, locateKeyPath(text, ['a"b']))).toBe('"a\\"b"')
  })

  it('takes the last of duplicate keys, as JSON.parse does', () => {
    const text = '{\n  "build": 1,\n  "build": 2\n}'
    expect(locateKeyPath(text, ['build'])).toEqual(range(2, 2, 9))
  })

  it('keeps a key with a dot as one key', () => {
    const text = '{ "watchos": { "team.id": 1 } }'
    expect(cut(text, locateKeyPath(text, ['watchos', 'team.id']))).toBe('"team.id"')
    expect(locateKeyPath(text, ['watchos', 'team'])).toEqual(range(0, 0, 31))
  })

  it('counts lines across \\r\\n and \\r, and columns in UTF-16 units', () => {
    expect(locateKeyPath('{\r\n"a": 1,\r\n"b": 2}', ['b'])).toEqual(range(2, 0, 3))
    expect(locateKeyPath('{\r"a": 1,\r"b": 2}', ['b'])).toEqual(range(2, 0, 3))
    expect(locateKeyPath('{ "😀": 1, "b": 2 }', ['b'])).toEqual(range(0, 11, 14))
  })

  it('skips a byte order mark', () => {
    expect(locateKeyPath('﻿{ "a": 1 }', ['a'])).toEqual(range(0, 3, 6))
  })

  it('falls back to the first line for text that is not JSON', () => {
    for (const text of [
      '{ "a": 1, }',
      '{ "a": 1 ',
      '{ a: 1 }',
      '{ "a": tru }',
      '{ "a": 1 } x',
      '{ "a": "\u0001" }',
      '',
    ]) {
      expect(locateKeyPath(text, ['a'])).toEqual(firstLineRange(text))
    }
    expect(locateKeyPath('{ "a": 1,\n}', ['a'])).toEqual(range(0, 0, 9))
  })

  it('reads every kind of value on the way', () => {
    const text =
      '{"n": -1.5e3, "t": true, "f": false, "z": null, "e": {}, "l": [], "o": {"x": [0, {"y": 1}]}}'
    expect(cut(text, locateKeyPath(text, ['o', 'x', 1, 'y']))).toBe('"y"')
    expect(cut(text, locateKeyPath(text, ['o', 'x', 0]))).toBe('0')
  })
})

describe('isJson', () => {
  it('agrees with JSON.parse', () => {
    expect(isJson(CONFIG)).toBe(true)
    expect(isJson('{ "a": 1, }')).toBe(false)
    expect(isJson('')).toBe(false)
  })
})
