import * as fs from 'fs'
import * as path from 'path'
import { findScreens, parseParams, positionAt, tokenize } from './screens'

const examples = path.resolve(__dirname, '..', '..', '..', 'examples')
const ids = (text: string): string[] => findScreens(text).map(screen => screen.id)
const needs = (text: string): Record<string, boolean> =>
  Object.fromEntries(findScreens(text).map(screen => [screen.id, screen.needsParams]))

describe('tokenize', () => {
  it('keeps strings, templates, comments and regular expressions whole', () => {
    const tokens = tokenize('a("x{", `t ${ { b: "}" } } u`, /[/}]+/g, 1 / 2) // c { \n/* d } */ e')
    expect(tokens.map(token => `${token.kind}:${token.text}`)).toEqual([
      'ident:a',
      'punct:(',
      'string:x{',
      'punct:,',
      'template:`t ${ { b: "}" } } u`',
      'punct:,',
      'regex:/[/}]+/g',
      'punct:,',
      'number:1',
      'punct:/',
      'number:2',
      'punct:)',
      'ident:e',
    ])
    expect(tokens[tokens.length - 1].line).toBe(1)
  })

  it('reads a slash after a keyword as a regular expression and after a value as division', () => {
    expect(tokenize('return /}/').map(token => token.kind)).toEqual(['ident', 'regex'])
    expect(tokenize('x) / y / z').map(token => token.kind)).toEqual([
      'ident',
      'punct',
      'punct',
      'ident',
      'punct',
      'ident',
    ])
  })
})

describe('findScreens', () => {
  it('finds the screens of the examples at their keys', () => {
    const workouts = fs.readFileSync(path.join(examples, 'workouts', 'app', 'app.js'), 'utf8')
    const found = findScreens(workouts)
    expect(found.map(screen => [screen.id, positionAt(workouts, screen.offset).line + 1])).toEqual([
      ['home', 23],
      ['detail', 43],
    ])
    // Untyped: the screen that reads `params` needs them.
    expect(needs(workouts)).toEqual({ home: false, detail: true })

    const tempo = fs.readFileSync(path.join(examples, 'tempo', 'app', 'app.ts'), 'utf8')
    expect(needs(tempo)).toEqual({
      home: false,
      plan: true,
      run: true,
      summary: true,
      breathe: false,
      history: false,
      settings: false,
      privacy: false,
      account: false,
      signIn: false,
    })
  })

  it('reads function, object, method and quoted forms, at the first level only', () => {
    const text = `
      import { defineApp } from '@wearjs/ui'
      defineApp({
        state: { screens: { nope: 1 } },
        screens: {
          home: () => WScreen({ title: 'Home', body: { inner: 1 } }),
          'detail-view': { render: ({ params }) => x(params.id), canEnter: () => true },
          "settings": function () { return { deep: { screen: 1 } } },
          async later({ navigate }) { return navigate('home') },
          about,
        },
      })`
    expect(ids(text)).toEqual(['home', 'detail-view', 'settings', 'later', 'about'])
    expect(needs(text)['detail-view']).toBe(true)
    const [home] = findScreens(text)
    expect(positionAt(text, home.offset)).toEqual({ line: 5, character: 10 })
  })

  it('gives no lens inside strings, comments, templates or regular expressions', () => {
    const text = `
      const doc = "defineApp({ screens: { fake: 1 } })"
      // defineApp({ screens: { commented: 1 } })
      /* defineApp({ screens: { block: 1 } }) */
      const t = \`defineApp({ screens: { templated: \${x} } })\`
      const r = /defineApp\\({ screens: { regex: 1 } }\\)/
      defineApp({ screens: { real: () => r, other: () => "}" } })`
    expect(ids(text)).toEqual(['real', 'other'])
  })

  it('gives up on shapes it cannot read: a variable, spread or computed keys, a declaration', () => {
    expect(ids('const screens = { a: 1 }; defineApp({ screens })')).toEqual([])
    expect(ids('defineApp({ screens: allScreens })')).toEqual([])
    expect(ids('defineApp({ screens: { ...base, [key]: x, b: y } })')).toEqual(['b'])
    expect(ids('export function defineApp(definition) { return { screens: { x: 1 } } }')).toEqual(
      [],
    )
    expect(ids('defineApp(definition)')).toEqual([])
    expect(ids('defineApp({ screens: { a: () => (1 }')).toEqual([])
  })

  it('reads the routes type of the call, with nested type arguments', () => {
    const text = `
      interface Routes extends RoutesBase {
        home: undefined
        detail: { workout: string; laps: number[] }
        readonly settings?: { tab: string }
        log: RouteParams | undefined
        'quoted-name': Map<string, number>
      }
      type Other = { home: { x: 1 } }
      export const app = defineApp<State<Map<string, number>>, Routes>({
        state: {},
        screens: {
          home: ({ params }) => x(params),
          detail: () => y,
          settings: () => z,
          log: () => w,
          'quoted-name': () => v,
          unknown: ({ params }) => params.x,
        },
      })`
    expect(needs(text)).toEqual({
      home: false,
      detail: true,
      settings: false,
      log: false,
      'quoted-name': true,
      unknown: true,
    })
    const aliased = `type R = { home: undefined; plan: { id: string } }
      defineApp<S, R>({ screens: { home: () => a, plan: () => b } })`
    expect(needs(aliased)).toEqual({ home: false, plan: true })
  })

  it('keeps the commas of type arguments inside a screen', () => {
    const text = `defineApp<S, R>({
      screens: {
        home: (): Triple<A, B, C> => x,
        list: () => pick<A, Bar<X, Y>>(y),
        wide: (n = 1 < 2) => z,
        last: () => w,
      },
    })`
    expect(ids(text)).toEqual(['home', 'list', 'wide', 'last'])
  })

  it('falls back to reading params when the routes type is not in the file', () => {
    const text = `import type { Routes } from './routes'
      defineApp<State, Routes>({ screens: { home: () => a, plan: ({ params }) => b(params) } })`
    expect(needs(text)).toEqual({ home: false, plan: true })
  })

  it('finds every call in a file and none in a file without one', () => {
    expect(ids('defineApp({ screens: { a: f } }); ui.defineApp({ screens: { b: g } })')).toEqual([
      'a',
      'b',
    ])
    expect(ids('const x = 1 < 2 && 3 > defineApp')).toEqual([])
    expect(ids('')).toEqual([])
  })
})

describe('parseParams', () => {
  it('takes empty text as no params and a JSON object as params', () => {
    expect(parseParams('  ')).toEqual({ ok: true })
    expect(parseParams('{"planId": "easy"}')).toEqual({ ok: true, params: { planId: 'easy' } })
  })

  it('refuses text that is not a JSON object', () => {
    for (const input of ['{', '[1]', '"x"', 'null', '3']) {
      expect(parseParams(input).ok).toBe(false)
    }
  })
})
