import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { buildSync } from 'esbuild'
import * as ts from 'typescript'
import { checkBundle } from './commands/check'
import { buildDeviceBundleDetailed, lowerToEs5 } from './commands/sync'
import {
  aliasedParentMessage,
  logicalSuperMessage,
  primitiveParentMessage,
  WEAR_LOWERING_HELPERS,
} from './lowering'
import { parseSourceMap } from './source-map'

/**
 * The class transform of the ES5 lowering. Each source is bundled twice: as
 * the device bundle's first two stages make it (esbuild to ES2017 with the
 * helpers in the banner, then `lowerToEs5`), and with native classes
 * (esbuild to `esnext`). Both run in `vm`; the lowered one in a context
 * without `Reflect` and `Proxy`, which Rhino lacks. The source stores its
 * results in `globalThis.result`.
 */

const bundle = (source: string, target: string): string =>
  buildSync({
    stdin: { contents: source, loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'neutral',
    target,
    ...(target === 'esnext' ? {} : { banner: { js: WEAR_LOWERING_HELPERS } }),
    logLevel: 'silent',
  }).outputFiles[0].text

const lower = (source: string): ReturnType<typeof lowerToEs5> =>
  lowerToEs5(bundle(source, 'es2017'))

/** Runs `code` and returns `globalThis.result` as JSON values, once the promise jobs have run. */
async function run(code: string, { lowered }: { lowered: boolean }): Promise<unknown> {
  const context: Record<string, unknown> = lowered ? { Reflect: undefined, Proxy: undefined } : {}
  context.globalThis = context
  vm.runInNewContext(code, context)
  await new Promise(resolve => setTimeout(resolve, 0))
  return JSON.parse(JSON.stringify(context.result ?? null))
}

/** The results of `source` lowered, after checking that they equal the results with native classes. */
async function sameAsNative(source: string): Promise<any> {
  const output = lower(source)
  expect(output.outputText).not.toMatch(/\bclass\s+[A-Za-z]/)
  expect(output.unlowered).toEqual([])
  const lowered = await run(output.outputText, { lowered: true })
  expect(lowered).toEqual(await run(bundle(source, 'esnext'), { lowered: false }))
  return lowered
}

describe('the class transform of the ES5 lowering', () => {
  it('keeps a subclass of Error two levels deep: instanceof, methods, name, text and stack', async () => {
    const result = await sameAsNative(`
      class AppError extends Error {
        constructor(message, code) {
          super(message)
          this.name = 'AppError'
          this.code = code
        }
        describe() { return this.name + '/' + this.code }
      }
      class NotFound extends AppError {
        constructor(what) {
          super(what + ' missing', 'E_NOT_FOUND')
          this.name = 'NotFound'
        }
        get what() { return this.message.split(' ')[0] }
      }
      let caught
      try { throw new NotFound('item') } catch (error) { caught = error }
      globalThis.result = {
        instance: [caught instanceof NotFound, caught instanceof AppError, caught instanceof Error],
        methods: [caught.describe(), caught.what],
        name: caught.name,
        message: caught.message,
        text: String(caught),
        stack: typeof caught.stack,
        tag: Object.prototype.toString.call(caught),
      }
    `)
    expect(result.instance).toEqual([true, true, true])
    expect(result.methods).toEqual(['NotFound/E_NOT_FOUND', 'item'])
    expect(result.text).toBe('NotFound: item missing')
  })

  it('keeps a subclass of an error subtype, its statics and its stack', async () => {
    const result = await sameAsNative(`
      class Invalid extends TypeError {
        static create(text) { return new this(text) }
        get kind() { return 'invalid' }
      }
      const error = Invalid.create('bad value')
      globalThis.result = [
        error instanceof Invalid,
        error instanceof TypeError,
        error.kind,
        error.name,
        String(error.stack).indexOf('bad value') >= 0,
        Invalid.prototype instanceof TypeError,
      ]
    `)
    expect(result).toEqual([true, true, 'invalid', 'TypeError', true, true])
  })

  it('gives a lowered subclass of a built-in the helper as its parent function', async () => {
    // The one difference left: the class's own prototype is the wrapper,
    // whose prototype is the built-in.
    const source = `
      class Invalid extends TypeError {}
      const parent = Object.getPrototypeOf(Invalid)
      globalThis.result = [parent === TypeError, Object.getPrototypeOf(parent) === TypeError]
    `
    expect(await run(lower(source).outputText, { lowered: true })).toEqual([false, true])
  })

  it('keeps a subclass of Array: instanceof, isArray, methods, statics and species results', async () => {
    const result = await sameAsNative(`
      class List extends Array {
        sum() { return this.reduce((total, n) => total + n, 0) }
      }
      const list = List.from([1, 2, 3])
      const doubled = list.map(n => n * 2)
      const kept = list.filter(n => n > 1)
      globalThis.result = {
        instance: [list instanceof List, Array.isArray(list), new List() instanceof List],
        sum: list.sum(),
        species: [doubled instanceof List, doubled.sum(), kept instanceof List, kept.sum()],
        of: [List.of(4, 5) instanceof List, List.of(4, 5).sum()],
        construct: [new List(3).length, new List(1, 2).sum()],
        length: list.length,
      }
    `)
    expect(result.instance).toEqual([true, true, true])
    expect(result.species).toEqual([true, 12, true, 5])
  })

  it('constructs a subclass of Map, Set, WeakMap and WeakSet with new', async () => {
    const result = await sameAsNative(`
      class Bag extends Map {
        total() { let sum = 0; this.forEach(value => { sum += value }); return sum }
      }
      class Tags extends Set {
        list() { return [...this].join() }
      }
      class Notes extends WeakMap {}
      class Seen extends WeakSet {}
      const bag = new Bag([['a', 1], ['b', 2]])
      bag.set('c', 3)
      const key = {}
      const notes = new Notes([[key, 'note']])
      const seen = new Seen([key])
      globalThis.result = {
        map: [bag instanceof Bag, bag instanceof Map, bag.size, bag.total(), bag.get('a')],
        set: [new Tags(['x', 'y', 'x']) instanceof Tags, new Tags(['x', 'y', 'x']).list()],
        weak: [notes instanceof Notes, notes.get(key), seen instanceof Seen, seen.has(key)],
      }
    `)
    expect(result.map).toEqual([true, true, 3, 6, 1])
  })

  it('constructs a subclass of Promise whose then, statics and await keep the subclass', async () => {
    const result = await sameAsNative(`
      class Task extends Promise {
        label() { return 'task' }
      }
      const task = new Task(resolve => resolve(2))
      const next = task.then(value => value * 2)
      const result = {
        instance: [task instanceof Task, task instanceof Promise, task.label()],
        species: [next instanceof Task, Task.resolve(1) instanceof Task],
      }
      ;(async () => {
        result.value = await next
        result.all = await Task.all([1, Task.resolve(2)])
        globalThis.result = result
      })()
    `)
    expect(result).toEqual({
      instance: [true, true, 'task'],
      species: [true, true],
      value: 4,
      all: [1, 2],
    })
  })

  it('constructs a subclass of a typed array, ArrayBuffer and DataView with new', async () => {
    await sameAsNative(`
      class Bytes extends Uint8Array {
        first() { return this[0] }
      }
      class Buffer extends ArrayBuffer {}
      class View extends DataView {}
      const bytes = new Bytes(3)
      bytes[0] = 300
      const buffer = new Buffer(4)
      const view = new View(buffer)
      view.setUint8(1, 7)
      globalThis.result = [
        bytes instanceof Bytes,
        bytes.length,
        bytes.first(),
        buffer instanceof Buffer,
        buffer.byteLength,
        view instanceof View,
        new Uint8Array(buffer)[1],
      ]
    `)
  })

  it('keeps a subclass of RegExp: instanceof, methods and the string methods that take it', async () => {
    const result = await sameAsNative(`
      class Pattern extends RegExp {
        describe() { return 'pattern ' + this.source }
      }
      const numbers = new Pattern('[0-9]+', 'g')
      globalThis.result = [
        numbers instanceof Pattern,
        numbers instanceof RegExp,
        numbers.describe(),
        numbers.flags,
        String(numbers),
        'a1b22'.replace(numbers, '#'),
        'a1b22'.match(numbers),
        new Pattern('(b)').exec('abc')[1],
      ]
    `)
    expect(result.slice(0, 3)).toEqual([true, true, 'pattern [0-9]+'])
  })

  it('lets super getters and setters see the instance, the static ones the class', async () => {
    const result = await sameAsNative(`
      class Shape {
        constructor(sides) { this.sides = sides }
        get kind() { return 'shape of ' + this.sides }
        get value() { return this._value }
        set value(next) { this._value = next }
        static get label() { return 'shapes ' + this.tag }
      }
      class Square extends Shape {
        constructor(size) { super(4); this.size = size }
        get kind() { return 'square ' + this.size + ' (' + super.kind + ')' }
        get value() { return super.value }
        set value(next) { super.value = next * 2 }
        static get label() { return 'squares, ' + super.label }
      }
      Square.tag = 'S'
      const one = new Square(1)
      const two = new Square(2)
      one.value = 3
      globalThis.result = {
        getter: two.kind,
        setter: [one.value, two.value, Object.prototype.hasOwnProperty.call(one, '_value')],
        shared: Object.prototype.hasOwnProperty.call(Shape.prototype, '_value'),
        statics: Square.label,
      }
    `)
    expect(result).toEqual({
      getter: 'square 2 (shape of 4)',
      setter: [6, null, true],
      shared: false,
      statics: 'squares, shapes S',
    })
  })

  it('passes the instance to super accessors inside arrow functions, async methods and async generators', async () => {
    const result = await sameAsNative(`
      class Base {
        constructor() { this.n = 1 }
        get v() { return 'base ' + this.n }
      }
      class Sub extends Base {
        arrow() { return [1].map(() => super.v)[0] }
        async later() { await null; return super.v }
        async *values() { yield super.v }
      }
      const sub = new Sub()
      const result = { arrow: sub.arrow() }
      sub.later().then(value => {
        result.async = value
        return sub.values().next()
      }).then(step => {
        result.generator = step.value
        globalThis.result = result
      })
    `)
    expect(result).toEqual({ arrow: 'base 1', async: 'base 1', generator: 'base 1' })
  })

  it('reads and writes once for compound assignment and increments, with a computed key evaluated once', async () => {
    await sameAsNative(`
      class Base {
        get count() { return this._count || 0 }
        set count(next) { this._count = next }
      }
      class Sub extends Base {
        bump() {
          let keys = 0
          const key = () => { keys++; return 'count' }
          super.count = 1
          super.count += 2
          super[key()] *= 3
          const before = super[key()]++
          ++super.count
          const after = super.count--
          return [super.count, before, after, keys]
        }
      }
      globalThis.result = new Sub().bump()
    `)
  })

  it('assigns through destructuring and for...of targets', async () => {
    const result = await sameAsNative(`
      class Base {
        set a(v) { this._a = 'set ' + v }
        get a() { return this._a }
      }
      class Sub extends Base {
        fill() {
          ;[super.a, { b: super.b = 5 }] = [1, {}]
          for (super.c of [7, 8]);
          return [this.a, this.b, this.c]
        }
      }
      globalThis.result = new Sub().fill()
    `)
    expect(result).toEqual(['set 1', 5, 8])
  })

  it('leaves super method calls and the methods of object literals as they were', async () => {
    await sameAsNative(`
      class Root {
        static make() { return new this() }
        m() { return 'root m' }
      }
      class Sub extends Root {
        static make() { return super.make() }
        m() {
          const other = { m() { return 'literal' }, get who() { return 'literal getter' } }
          return [super.m(), super['m'](), other.m(), other.who]
        }
      }
      globalThis.result = [Sub.make() instanceof Sub, new Sub().m()]
    `)
  })

  it('gives a new name only to a class with a super access and no variable', async () => {
    const source = `
      class Root { get who() { return 'root' } }
      const mixin = Base => class extends Base { get who() { return 'mixed ' + super.who } }
      const Named = class extends Root { get who() { return 'named ' + super.who } }
      const Mixed = mixin(Root)
      globalThis.result = [new Mixed().who, new Named().who, Named.name, Mixed.name]
    `
    const lowered = await run(lower(source).outputText, { lowered: true })
    const native = await run(bundle(source, 'esnext'), { lowered: false })
    expect(native).toEqual(['mixed root', 'named root', 'Named', ''])
    expect(lowered).toEqual(['mixed root', 'named root', 'Named', '__wearClass1'])
  })

  it('leaves a class it has nothing to change in as the compiler alone lowers it', () => {
    const source = `
      class Greeter {
        constructor(name) { this.name = name }
        greet() { return 'Hello ' + this.name }
      }
      class Loud extends Greeter {
        greet() { return super.greet().toUpperCase() }
      }
      globalThis.result = [new Greeter('a').greet(), new Loud('b').greet(), Greeter.name, Loud.name]
    `
    const text = bundle(source, 'es2017')
    // esbuild's form of a class: an anonymous class expression in a variable.
    expect(text).toMatch(/var Greeter = class \{/)
    const plain = ts.transpileModule(text, {
      fileName: 'app.js',
      compilerOptions: {
        allowJs: true,
        target: ts.ScriptTarget.ES5,
        module: ts.ModuleKind.None,
        downlevelIteration: true,
      },
    }).outputText
    expect(lowerToEs5(text).outputText).toBe(plain)
    expect(plain).toContain('function Greeter(')
    expect(plain).toContain('function Loud(')
  })

  it('names a changed class expression after its variable, as the engine does', async () => {
    const source = `
      class Root { get who() { return 'root' } }
      const WithSuper = class extends Root { get who() { return 'with ' + super.who } }
      const Failure = class extends Error {}
      let Assigned
      Assigned = class extends Array {}
      globalThis.result = [
        WithSuper.name,
        new WithSuper().who,
        Failure.name,
        new Failure('x') instanceof Failure,
        Assigned.name,
        new Assigned() instanceof Assigned,
      ]
    `
    const text = bundle(source, 'es2017')
    expect(text).toMatch(/var WithSuper = class extends Root \{/)
    expect(text).toMatch(/var Failure = class extends Error \{/)
    const output = lowerToEs5(text).outputText
    for (const name of ['WithSuper', 'Failure', 'Assigned']) {
      expect(output).toContain(`function ${name}(`)
    }
    expect(output).not.toMatch(/class_\d|__wearClass/)
    const lowered = await run(output, { lowered: true })
    expect(lowered).toEqual(['WithSuper', 'with root', 'Failure', true, 'Assigned', true])
    expect(lowered).toEqual(await run(bundle(source, 'esnext'), { lowered: false }))
  })

  it('lowers the logical assignments to a super property', async () => {
    // esbuild rewrites them for the ES2017 target (see the next spec), so
    // these reach the transform only from text that keeps them.
    const source = `
      class Base {}
      class Sub extends Base {
        fill() {
          super.x ||= 'x'
          super.x &&= super.x + '!'
          super.y ??= 'y'
          super.z ??= 'z'
          return [this.x, this.y, this.z]
        }
      }
      Base.prototype.z = 'kept'
      globalThis.result = new Sub().fill()
    `
    const output = lowerToEs5(`${WEAR_LOWERING_HELPERS}\n${source}`)
    expect(output.unlowered).toEqual([])
    const lowered = await run(output.outputText, { lowered: true })
    // A super read finds the parent's property, not the instance's: `&&=` sets nothing.
    expect(lowered).toEqual(['x', 'y', 'kept'])
    expect(lowered).toEqual(await run(source, { lowered: false }))
  })
})

describe('what the class transform cannot lower', () => {
  const found = (source: string): { message: string; text: string }[] => {
    const text = bundle(source, 'es2017')
    return lowerToEs5(text).unlowered.map(entry => ({
      message: entry.message,
      text: text.slice(entry.start, entry.end),
    }))
  }

  it.each(['Date', 'String', 'Number', 'Boolean'])('reports a class that extends %s', name => {
    expect(found(`class Mine extends ${name} {}\nglobalThis.result = new Mine()`)).toEqual([
      { message: primitiveParentMessage(name), text: name },
    ])
  })

  it('makes plain objects of a lowered subclass of Date', async () => {
    const source = `
      class Day extends Date {}
      try { globalThis.result = typeof new Day(0).getTime() } catch (error) { globalThis.result = error.name }
    `
    expect(await run(bundle(source, 'esnext'), { lowered: false })).toBe('number')
    expect(await run(lower(source).outputText, { lowered: true })).toBe('TypeError')
  })

  it('reports a parent reached through another name', () => {
    expect(
      found(`
        const Failure = Error
        class Mine extends Failure {}
        class Other extends globalThis.Error {}
        class Bag extends globalThis.Set {}
        globalThis.result = [new Mine(), new Other(), new Bag()]
      `),
    ).toEqual([
      { message: aliasedParentMessage('Failure', 'Error'), text: 'Failure' },
      { message: aliasedParentMessage('globalThis.Error', 'Error'), text: 'globalThis.Error' },
      { message: aliasedParentMessage('globalThis.Set', 'Set'), text: 'globalThis.Set' },
    ])
  })

  it('does not report a name that the bundle binds more than once', () => {
    expect(
      found(`
        const Base = Error
        function mixin(Base) { return class extends Base {} }
        globalThis.result = [Base, mixin(Object)]
      `),
    ).toEqual([])
  })

  it('neither reports nor wraps a parent that the bundle declares under a built-in name', () => {
    const source = `
      class Map { get size() { return 'own' } }
      class Mine extends Map {}
      globalThis.result = new Mine().size
    `
    expect(found(source)).toEqual([])
    expect(lower(source).outputText).not.toContain('__wearBuiltin(')
  })

  it('reports the logical assignment to a super property that esbuild cannot lower', async () => {
    const source = `
      class Base {}
      class Sub extends Base { fill() { super.x ||= 'x'; return this.x } }
      try { globalThis.result = new Sub().fill() } catch (error) { globalThis.result = error.name }
    `
    expect(found(source)).toEqual([{ message: logicalSuperMessage, text: 'super' }])
    // The lowered text parses, and the assignment fails when it runs.
    expect(await run(lower(source).outputText, { lowered: true })).toBe('TypeError')
  })
})

describe('the warnings of wear sync for what the transform cannot lower', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-lowering-'))
    fs.writeFileSync(
      path.join(dir, 'wear.config.json'),
      JSON.stringify({ appId: 'com.example.app', appName: 'App', appDir: 'app' }),
    )
    fs.mkdirSync(path.join(dir, 'app'))
    fs.writeFileSync(
      path.join(dir, 'app', 'app.js'),
      "import { Day } from './day'\nconsole.log('first line')\nconsole.log(new Day())\n",
    )
    fs.writeFileSync(
      path.join(dir, 'app', 'day.js'),
      '// A day of the calendar.\nexport class Day extends Date {}\n',
    )
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const problem = {
    message: primitiveParentMessage('Date'),
    file: 'app/day.js',
    line: 2,
    column: 26,
    length: 4,
  }
  const expected = { level: 'warning', ...problem }

  it.each([false, true])('places it in the developer source (dev: %s)', dev => {
    const build = buildDeviceBundleDetailed(dir, { dev, engines: ['quickjs', 'rhino'] })
    expect(build.engine).toEqual([expected])
    // Whatever the platforms: the same lowered script goes to each.
    expect(buildDeviceBundleDetailed(dir, { dev, engines: [] }).engine).toEqual([expected])
    expect(buildDeviceBundleDetailed(dir, { dev }).engine).toBeUndefined()
  })

  it('reports it in wear sync --check as a warning, not an error', () => {
    expect(checkBundle(dir)).toEqual({ errors: [], warnings: [problem] })
  })

  it('keeps the maps of a development bundle exact with the helpers in front', () => {
    const build = buildDeviceBundleDetailed(dir, { dev: true })
    const lowering = parseSourceMap(build.maps!.lowering)!
    const bundled = parseSourceMap(build.maps!.bundle)!
    const lines = build.code.split('\n').slice(1)
    const line = lines.findIndex(text => text.includes('first line'))
    expect(line).toBeGreaterThan(WEAR_LOWERING_HELPERS.split('\n').length)
    const column = lines[line].indexOf('console')
    const step = lowering.lookup(line + 1, column + 1)!
    expect(bundled.lookup(step.line, step.column)).toMatchObject({
      source: 'app/app.js',
      line: 2,
      column: 1,
    })
  })
})
