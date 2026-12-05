import * as fs from 'fs'
import * as path from 'path'
import {
  NATIVE_DIR,
  TOKEN_PATTERN,
  applyDirectives,
  applyTokens,
  readNativeFile,
  withKotlinPackage,
} from './native-files'
import { descriptorNativeFiles } from '../plugins/contributions'
import { pluginFilePath } from '../plugins/resolved'
import { workspacePlugins } from '../../test/workspace-plugins'

const text = (...lines: string[]): string => lines.join('\n')

describe('line directives', () => {
  it('keeps a block whose key is on and drops the directive lines', () => {
    const source = text('a', '//#wear if health', 'b', '//#wear end', 'c', '')
    expect(applyDirectives('f', source, { health: true })).toBe(text('a', 'b', 'c', ''))
    expect(applyDirectives('f', source, { health: false })).toBe(text('a', 'c', ''))
  })

  it('takes the else branch when the key is off', () => {
    const source = text('//#wear if push', 'on', '//#wear else', 'off', '//#wear end')
    expect(applyDirectives('f', source, { push: true })).toBe('on')
    expect(applyDirectives('f', source, { push: false })).toBe('off')
  })

  it('reads an or-list and a negation', () => {
    const source = text(
      '//#wear if a || b',
      'x',
      '//#wear end',
      '//#wear if !a',
      'y',
      '//#wear end',
    )
    expect(applyDirectives('f', source, { a: false, b: true })).toBe(text('x', 'y'))
    expect(applyDirectives('f', source, { a: false, b: false })).toBe('y')
    expect(applyDirectives('f', source, { a: true, b: false })).toBe('x')
  })

  it('nests blocks, so a nested block needs both keys', () => {
    const source = text('//#wear if a', '//#wear if b', 'ab', '//#wear end', 'a', '//#wear end')
    expect(applyDirectives('f', source, { a: true, b: true })).toBe(text('ab', 'a'))
    expect(applyDirectives('f', source, { a: true, b: false })).toBe('a')
    expect(applyDirectives('f', source, { a: false, b: true })).toBe('')
  })

  it('accepts the XML form', () => {
    const source = text('<a/>', '<!--#wear if a -->', '<b/>', '<!--#wear end -->')
    expect(applyDirectives('f', source, { a: false })).toBe('<a/>')
  })

  it('refuses an unknown key, an unknown directive and unbalanced blocks', () => {
    expect(() => applyDirectives('f', text('//#wear if nope', '//#wear end'), {})).toThrow(
      'f:1: directive names "nope", which has no value',
    )
    expect(() => applyDirectives('f', '//#wear if a', { a: true })).toThrow('not closed')
    expect(() => applyDirectives('f', '//#wear end', {})).toThrow('end without an open if')
    expect(() => applyDirectives('f', '//#wear else', {})).toThrow('else without an open if')
    expect(() => applyDirectives('f', '//#wear when a', { a: true })).toThrow(
      'unknown directive "when a"',
    )
    expect(() => applyDirectives('f', text('//#wear if a && b', '//#wear end'), {})).toThrow(
      'not a key list',
    )
  })
})

describe('tokens', () => {
  it('replaces every token, including text with $ patterns', () => {
    expect(applyTokens('f', 'a __WEAR_TOKEN_X__ b __WEAR_TOKEN_X__', { X: "$'$&" })).toBe(
      "a $'$& b $'$&",
    )
  })

  it('refuses a token without a value', () => {
    expect(() => applyTokens('f', '__WEAR_TOKEN_MISSING__', {})).toThrow(
      'f: token MISSING has no value',
    )
  })

  it('leaves the shells’ own __WEAR_…__ identifiers alone', () => {
    expect(applyTokens('f', '__WEAR_RESTORE__ __WEAR_BUNDLE_ID__', {})).toBe(
      '__WEAR_RESTORE__ __WEAR_BUNDLE_ID__',
    )
  })
})

describe('the real files', () => {
  const all = (dir: string): string[] =>
    fs.readdirSync(path.join(NATIVE_DIR, dir), { withFileTypes: true }).flatMap(entry => {
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      return entry.isDirectory() ? all(rel) : [rel]
    })

  it('use only well-formed directives and tokens', () => {
    for (const file of all('').filter(name => name !== 'README.md')) {
      const source = readNativeFile(file)
      for (const line of source.split('\n')) {
        if (line.includes('#wear')) {
          expect([file, line]).toEqual([
            file,
            expect.stringMatching(
              /^(\/\/#wear (if [!\w| ]+|else|end)|<!--#wear (if [!\w| ]+|else|end) -->)$/,
            ),
          ])
        }
      }
      for (const match of source.matchAll(TOKEN_PATTERN)) {
        expect(match[1]).toMatch(/^[A-Z][A-Z0-9_]*$/)
      }
    }
  })

  it('are each read by a generator or named by a plugin descriptor, and every path named exists', () => {
    const plugins = workspacePlugins()
    const relative = (file: string): string =>
      path.relative(NATIVE_DIR, file).split(path.sep).join('/')
    const named = new Set<string>(plugins.flatMap(descriptorNativeFiles).map(relative))
    const modules = [
      ...fs
        .readdirSync(__dirname)
        .filter(module => module.endsWith('.ts') && !module.endsWith('.spec.ts'))
        .map(module => path.join(__dirname, module)),
      path.join(__dirname, '..', 'plugins', 'resolved.ts'),
    ]
    for (const module of modules) {
      const source = fs.readFileSync(module, 'utf8')
      for (const match of source.matchAll(/(?:readNativeFile|renderNativeFile)\(\s*'([^']+)'/g)) {
        named.add(match[1])
      }
      // A plugin file the CLI reads by name (the phone link's codec), for each plugin that has it.
      for (const match of source.matchAll(/'(native\/[^']+)'/g)) {
        for (const plugin of plugins) {
          const file = pluginFilePath(plugin, match[1])
          if (fs.existsSync(file)) named.add(relative(file))
        }
      }
    }
    const files = all('').filter(name => name !== 'README.md')
    expect(files.filter(file => !named.has(file))).toEqual([])
    expect([...named].filter(file => !files.includes(file))).toEqual([])
  })

  it('declare the Kotlin shell package on their first line', () => {
    for (const file of all('').filter(name => name.endsWith('.kt'))) {
      const first = readNativeFile(file).split('\n')[0]
      expect([file, first]).toEqual([
        file,
        expect.stringMatching(/^package wearjs\.(shell|app|phone)$/),
      ])
    }
    expect(withKotlinPackage('package wearjs.shell\n\nclass A\n', 'com.example.a')).toBe(
      'package com.example.a\n\nclass A\n',
    )
  })
})
