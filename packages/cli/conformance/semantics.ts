/**
 * Language behaviour after the stages of a device bundle (esbuild to ES2017,
 * then the lowering to ES5): each entry of the result is computed with syntax
 * the engines only see in its lowered form. Every engine must agree with
 * Node on every value. The results land in `globalThis.__semantics` once the
 * promise jobs of the evaluation have run.
 */

const results: Record<string, unknown> = {}

/**
 * The value of `check`, or what it threw (`throws <name>: <message>`), so that
 * one check an engine fails does not hide the others.
 */
function measured<T>(check: () => T): T | string {
  try {
    return check()
  } catch (error) {
    return `throws ${(error as Error).name}: ${(error as Error).message}`
  }
}

class Shape {
  constructor(readonly sides: number) {}
  get kind(): string {
    return `shape of ${this.sides}`
  }
  describe(): string {
    return `${this.kind}`
  }
  static create(sides: number): Shape {
    return new this(sides)
  }
}

class Square extends Shape {
  constructor(readonly size: number) {
    super(4)
  }
  override get kind(): string {
    return `square ${this.size}`
  }
  override describe(): string {
    return `${super.describe()} (${super.kind})`
  }
}

results.classes = {
  describe: new Square(2).describe(),
  instance: new Square(1) instanceof Shape,
  staticThis: Square.create(3) instanceof Square,
}

class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message)
    this.name = 'AppError'
  }
  describe(): string {
    return `${this.name} ${this.code}`
  }
}

class NotFound extends AppError {
  constructor(what: string) {
    super(`${what} missing`, 'E_NOT_FOUND')
    this.name = 'NotFound'
  }
}

const caught = (() => {
  try {
    throw new AppError('bad', 'E_BAD')
  } catch (error) {
    return {
      instance: error instanceof AppError,
      error: error instanceof Error,
      name: (error as AppError).name,
      message: (error as AppError).message,
      code: (error as AppError).code,
      text: String(error),
      method: measured(() => (error as AppError).describe()),
    }
  }
})()
results.errorSubclass = caught

results.errorSubclassDeep = measured(() => {
  const deep = new NotFound('item')
  return {
    instance: [deep instanceof NotFound, deep instanceof AppError, deep instanceof Error],
    name: deep.name,
    text: String(deep),
    stack: measured(() => typeof deep.stack),
  }
})

class List extends Array<number> {
  sum(): number {
    let total = 0
    for (let i = 0; i < this.length; i++) total += this[i]
    return total
  }
}

const list = measured(() => {
  const made = new List()
  made.push(1, 2, 3)
  return made
})
results.arraySubclass = measured(() => ({
  instance: list instanceof List,
  isArray: Array.isArray(list),
  sum: measured(() => (list as List).sum()),
  length: (list as List).length,
  sized: measured(() => new List(3).length),
}))
results.arraySpecies = {
  from: measured(() => List.from([1]) instanceof List),
  of: measured(() => List.of(1) instanceof List),
  map: measured(() => (list as List).map(n => n * 2) instanceof List),
  filter: measured(() => (list as List).filter(n => n > 1) instanceof List),
  slice: measured(() => (list as List).slice(1) instanceof List),
}

class Pattern extends RegExp {
  describe(): string {
    return `pattern ${this.source}`
  }
}

results.regexpSubclass = measured(() => {
  const numbers = new Pattern('[0-9]+', 'g')
  return {
    instance: [numbers instanceof Pattern, numbers instanceof RegExp],
    method: measured(() => numbers.describe()),
    text: String(numbers),
    replace: measured(() => 'a1b22'.replace(numbers, '#')),
    match: measured(() => 'a1b22'.match(numbers)),
    exec: measured(() => (new Pattern('(b)').exec('abc') ?? [])[1]),
  }
})

class Bag extends Map<string, number> {
  total(): number {
    let sum = 0
    this.forEach(value => {
      sum += value
    })
    return sum
  }
}

class Tags extends Set<string> {
  list(): string {
    const out: string[] = []
    this.forEach(value => out.push(value))
    return out.join()
  }
}

class Notes extends WeakMap<object, string> {}
class Seen extends WeakSet<object> {}

results.collectionSubclass = {
  map: measured(() => {
    const bag = new Bag([
      ['a', 1],
      ['b', 2],
    ])
    bag.set('c', 3)
    return [bag instanceof Bag, bag instanceof Map, bag.size, bag.total(), bag.get('a')]
  }),
  set: measured(() => {
    const tags = new Tags(['x', 'y', 'x'])
    return [tags instanceof Tags, tags instanceof Set, tags.size, tags.list()]
  }),
  weak: measured(() => {
    const key = {}
    const notes = new Notes([[key, 'note']])
    const seen = new Seen([key])
    return [notes instanceof Notes, notes.get(key), seen instanceof Seen, seen.has(key)]
  }),
}

class Bytes extends Uint8Array {
  first(): number {
    return this[0]
  }
}

class Buffer extends ArrayBuffer {}
class View extends DataView {}

results.binarySubclass = {
  typedArray: measured(() => {
    const bytes = new Bytes(3)
    bytes[0] = 300
    return [bytes instanceof Bytes, bytes instanceof Uint8Array, bytes.length, bytes.first()]
  }),
  buffer: measured(() => {
    const buffer = new Buffer(4)
    const view = new View(buffer)
    view.setUint8(1, 7)
    return [
      buffer instanceof Buffer,
      buffer.byteLength,
      view instanceof View,
      new Uint8Array(buffer)[1],
    ]
  }),
}

class Task<T> extends Promise<T> {
  label(): string {
    return 'task'
  }
}

const task = measured(() => new Task<number>(resolve => resolve(2)))
results.promiseSubclass = measured(() => {
  const made = task as Task<number>
  return {
    instance: [made instanceof Task, made instanceof Promise, made.label()],
    then: measured(() => made.then(value => value) instanceof Task),
    resolve: measured(() => Task.resolve(1) instanceof Task),
  }
})

class Counter {
  protected stored = 0
  get value(): number {
    return this.stored
  }
  set value(next: number) {
    this.stored = next
  }
}

class Doubling extends Counter {
  override get value(): number {
    return super.value
  }
  override set value(next: number) {
    super.value = next * 2
  }
  bump(): number {
    super.value += 1
    return this.value
  }
  inArrow(): number {
    return [0].map(() => super.value)[0]
  }
  async later(): Promise<number> {
    await null
    return super.value
  }
}

const doubling = new Doubling()
const other = new Doubling()
results.superAccessors = {
  setter: measured(() => {
    doubling.value = 3
    return [doubling.value, other.value]
  }),
  onParentPrototype: Object.prototype.hasOwnProperty.call(Counter.prototype, 'stored'),
  compound: measured(() => doubling.bump()),
  arrow: measured(() => doubling.inArrow()),
}

function* counter(limit: number): Generator<number> {
  for (let i = 0; i < limit; i++) yield i
}

const iterated: string[] = []
for (const [key, value] of new Map([
  ['a', 1],
  ['b', 2],
])) {
  iterated.push(`${key}=${value}`)
}
for (const value of new Set(['x', 'y', 'x'])) iterated.push(value)
for (const value of counter(3)) iterated.push(String(value))
const custom = {
  *[Symbol.iterator]() {
    yield 'p'
    yield 'q'
  },
}
for (const value of custom) iterated.push(value)
results.iteration = iterated

const base = { a: 1, b: { c: 2 } }
const merged = { ...base, b: { ...base.b, d: 3 }, e: [...[1, 2], ...new Set([3])] }
const [first = 'none', , third = 'default', ...rest] = ['one', 'two', undefined, 'four', 'five']
const { a, missing = 'filled', ...others } = { a: 1, b: 2, c: 3 } as Record<string, unknown>
results.spreadAndDestructuring = {
  merged,
  first,
  third,
  rest,
  a,
  missing,
  others,
  args: Math.max(...[1, 5, 3]),
}

const zero = parseInt('0', 10)
const empty = ''.trim()
const maybe = (value: { deep?: { name?: string } } | undefined): unknown => [
  value?.deep?.name,
  value?.deep?.name ?? 'fallback',
  zero ?? 'zero kept',
  empty || 'empty replaced',
]
results.optional = [maybe(undefined), maybe({}), maybe({ deep: { name: 'n' } })]

results.template = `line ${1 + 1}
next ${'x'.repeat(3)}`

const closures: (() => number)[] = []
for (let i = 0; i < 3; i++) closures.push(() => i)
results.loopClosures = closures.map(fn => fn())

const found: string[] = []
outer: for (const row of [
  [1, 2],
  [3, 4],
]) {
  for (const cell of row) {
    if (cell === 3) break outer
    found.push(String(cell))
  }
}
results.labelledBreak = found

const holder: { value?: number } = {}
let stored = 0
Object.defineProperty(holder, 'value', {
  get: () => stored * 2,
  set: (next: number) => {
    stored = next
  },
  enumerable: true,
  configurable: true,
})
holder.value = 21
results.accessor = { value: holder.value, keys: Object.keys(holder) }

results.dates = {
  isoUtc: Date.parse('2026-01-02T03:04:05Z'),
  isoMillis: Date.parse('2026-01-02T03:04:05.678Z'),
  isoOffset: Date.parse('2026-01-02T03:04:05+02:00'),
  dateOnly: Date.parse('2026-01-02'),
  toIso: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)).toISOString(),
  invalid: isNaN(Date.parse('not a date')),
}

results.numbers = {
  fixed: [(1.005).toFixed(2), (0.5).toFixed(0), (1.45).toFixed(1), (123.456).toFixed(1)],
  binary: (10).toString(2),
  hex: (255).toString(16),
  precision: (0.1 + 0.2).toString(),
  large: String(1e21),
  small: String(1e-7),
  negativeZero: String(-0),
  parse: [parseInt('08'), parseFloat('3.14abc'), Number(''), Number('0x10')],
}

const people = [
  { name: 'b', age: 2 },
  { name: 'a', age: 1 },
  { name: 'c', age: 2 },
  { name: 'd', age: 1 },
  { name: 'e', age: 2 },
  { name: 'f', age: 1 },
  { name: 'g', age: 2 },
  { name: 'h', age: 1 },
  { name: 'i', age: 2 },
  { name: 'j', age: 1 },
  { name: 'k', age: 2 },
  { name: 'l', age: 1 },
]
results.sort = {
  stable: people
    .slice()
    .sort((x, y) => x.age - y.age)
    .map(person => person.name)
    .join(''),
  default: [10, 9, 1, 2].sort(),
  strings: ['b', 'B', 'a', 'A'].sort(),
}

results.strings = {
  compare: ['a' < 'B', 'a' < 'b', 'Z' < 'a', '10' < '9'],
  case: ['ß'.toUpperCase(), 'İ'.toLowerCase().length],
  trim: ' \t x \n'.trim(),
  split: 'a,b,,c'.split(','),
  slice: 'hello'.slice(-3),
  codePoint: '😀'.codePointAt(0),
}

results.json = {
  undefinedValue: JSON.stringify(undefined) === undefined,
  inObject: JSON.stringify({ a: undefined, b: NaN, c: Infinity, d: null }),
  inArray: JSON.stringify([undefined, NaN, () => 1]),
  nested: JSON.stringify([[1, [2, [3]]], { x: [{}] }]),
  lineSeparators: JSON.stringify('a b c'),
  control: JSON.stringify('\u0000\u001f'),
  indent: JSON.stringify({ a: [1] }, null, 2),
  parse: JSON.parse('{"a":[1,{"b":null}]}'),
}

async function steps(): Promise<string[]> {
  const order: string[] = []
  order.push('start')
  const value = await Promise.resolve('resolved')
  order.push(value)
  try {
    await Promise.reject(new AppError('rejected', 'E_REJ'))
  } catch (error) {
    order.push(`caught ${(error as AppError).code} ${error instanceof AppError}`)
  }
  const all = await Promise.all([1, Promise.resolve(2), new Promise(resolve => resolve(3))])
  order.push(all.join('+'))
  const settled = await Promise.allSettled([Promise.resolve('ok'), Promise.reject(new Error('no'))])
  results.allSettled = settled.map(entry => entry.status)
  results.promiseSubclassAsync = await (async () => {
    try {
      const doubled = await (task as Task<number>).then(value => value * 2)
      const all = await Task.all([1, Task.resolve(2)])
      return { doubled, all }
    } catch (error) {
      return `throws ${(error as Error).name}: ${(error as Error).message}`
    }
  })()
  results.superInAsync = await doubling.later().then(
    value => value,
    (error: Error) => `throws ${error.name}: ${error.message}`,
  )
  order.push('settled')
  return order
}

const sequence: string[] = []
Promise.resolve().then(() => sequence.push('job 1'))
sequence.push('sync')
Promise.resolve().then(() => sequence.push('job 2'))

steps().then(
  order => {
    results.async = order
    results.jobOrder = sequence
    ;(globalThis as { __semantics?: unknown }).__semantics = results
  },
  error => {
    results.async = `failed: ${String(error)}`
    ;(globalThis as { __semantics?: unknown }).__semantics = results
  },
)
