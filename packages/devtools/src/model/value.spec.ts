import { expandToDepth, flattenValue, isEqualValue, pathOf, valueKind } from './value'

const sample = {
  name: 'run',
  count: 3,
  on: true,
  none: null,
  tags: ['a', 'b'],
  nested: { deep: { leaf: 1 }, empty: {}, list: [] as number[] },
}

const summary = (rows: ReturnType<typeof flattenValue>): string[] =>
  rows.map(row => `${'  '.repeat(row.depth)}${row.key || '·'} ${row.kind} ${row.preview}`)

describe('valueKind', () => {
  it.each([
    [null, 'null'],
    [[], 'array'],
    [{}, 'object'],
    ['x', 'string'],
    [1, 'number'],
    [false, 'boolean'],
    [undefined, 'undefined'],
    [() => 1, 'undefined'],
  ])('classifies %p as %s', (value, kind) => {
    expect(valueKind(value)).toBe(kind)
  })
})

describe('flattenValue', () => {
  it('lists the children of a container root, collapsed', () => {
    const rows = flattenValue(sample)
    expect(summary(rows)).toEqual([
      'name string "run"',
      'count number 3',
      'on boolean true',
      'none null null',
      'tags array [2 items]',
      'nested object {3 keys}',
    ])
    expect(rows.map(row => row.expandable)).toEqual([false, false, false, false, true, true])
    expect(rows.every(row => !row.expanded)).toBe(true)
  })

  it('opens containers that are in the expanded set', () => {
    const rows = flattenValue(sample, new Set(['/tags', '/nested', '/nested/deep']))
    expect(summary(rows).slice(4)).toEqual([
      'tags array [2 items]',
      '  0 string "a"',
      '  1 string "b"',
      'nested object {3 keys}',
      '  deep object {1 key}',
      '    leaf number 1',
      '  empty object {}',
      '  list array []',
    ])
    expect(rows.find(row => row.path === '/nested/deep')?.expanded).toBe(true)
  })

  it('does not list children of a container whose parent is collapsed', () => {
    const rows = flattenValue(sample, new Set(['/nested/deep']))
    expect(rows.some(row => row.path === '/nested/deep/leaf')).toBe(false)
  })

  it('marks empty containers as not expandable', () => {
    const rows = flattenValue(sample, new Set(['/nested']))
    const empty = rows.filter(row => row.path === '/nested/empty' || row.path === '/nested/list')
    expect(empty.map(row => row.expandable)).toEqual([false, false])
  })

  it('gives rows their segments and a unique escaped path', () => {
    const rows = flattenValue({ 'a/b': { 'c~d': 1 } }, new Set(['/a~1b']))
    expect(rows.map(row => row.path)).toEqual(['/a~1b', '/a~1b/c~0d'])
    expect(rows[1].segments).toEqual(['a/b', 'c~d'])
    expect(pathOf(rows[1].segments)).toBe(rows[1].path)
  })

  it('returns one row for a primitive root, with an empty path', () => {
    const rows = flattenValue('hello')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      path: '',
      depth: 0,
      key: '',
      kind: 'string',
      preview: '"hello"',
    })
    expect(flattenValue(undefined)[0].preview).toBe('undefined')
    expect(flattenValue(null)[0].kind).toBe('null')
  })

  it('returns no rows for an empty container root and includes the root on request', () => {
    expect(flattenValue({})).toEqual([])
    expect(flattenValue([])).toEqual([])
    const rows = flattenValue({ a: 1 }, new Set(), { includeRoot: true })
    expect(rows.map(row => [row.path, row.depth, row.expanded])).toEqual([
      ['', 0, true],
      ['/a', 1, false],
    ])
  })

  it('numbers array children by index', () => {
    const rows = flattenValue([10, [20]], new Set(['/1']))
    expect(rows.map(row => [row.key, row.preview])).toEqual([
      ['0', '10'],
      ['1', '[1 item]'],
      ['0', '20'],
    ])
  })

  it('truncates long strings and keeps the full text', () => {
    const text = 'x'.repeat(30)
    const [row] = flattenValue({ text }, new Set(), { maxString: 10 })
    expect(row.preview).toBe(`"${'x'.repeat(10)}"…`)
    expect(row.full).toBe(text)
    const [short] = flattenValue({ text: 'x'.repeat(10) }, new Set(), { maxString: 10 })
    expect(short.full).toBeUndefined()
  })

  it('caps children per container with a "… N more" row', () => {
    const list = Array.from({ length: 7 }, (_, i) => i)
    const rows = flattenValue({ list }, new Set(['/list']), { maxChildren: 3 })
    expect(summary(rows)).toEqual([
      'list array [7 items]',
      '  0 number 0',
      '  1 number 1',
      '  2 number 2',
      '  · more … 4 more',
    ])
    expect(rows[rows.length - 1]).toMatchObject({ kind: 'more', more: 4, expandable: false })
    const exact = flattenValue(list, new Set(), { maxChildren: 7 })
    expect(exact.some(row => row.kind === 'more')).toBe(false)
  })

  it('caps the root listing too', () => {
    const rows = flattenValue({ a: 1, b: 2, c: 3 }, new Set(), { maxChildren: 2 })
    expect(rows.map(row => row.preview)).toEqual(['1', '2', '… 1 more'])
    expect(rows[2].depth).toBe(0)
  })

  it('does not open containers deeper than maxDepth', () => {
    const deep = { a: { b: { c: { d: 1 } } } }
    const open = new Set(['/a', '/a/b', '/a/b/c'])
    const rows = flattenValue(deep, open, { maxDepth: 2 })
    expect(rows.map(row => row.path)).toEqual(['/a', '/a/b', '/a/b/c'])
    expect(rows.map(row => row.expandable)).toEqual([true, true, false])
  })

  it('stays bounded for a very wide and deep value', () => {
    const wide = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [`k${i}`, { v: [1, 2, 3] }]),
    )
    const open = new Set(Object.keys(wide).map(key => `/${key}`))
    expect(flattenValue(wide, open)).toHaveLength(100 * 2 + 1)
  })

  it('carries the raw value', () => {
    expect(flattenValue({ a: [1] })[0].value).toEqual([1])
  })
})

describe('expandToDepth', () => {
  it('opens containers by level below the root', () => {
    expect(expandToDepth(sample, 0)).toEqual(new Set())
    expect(Array.from(expandToDepth(sample, 1)).sort()).toEqual(['/nested', '/tags'])
    expect(Array.from(expandToDepth(sample, 2)).sort()).toEqual([
      '/nested',
      '/nested/deep',
      '/nested/empty',
      '/nested/list',
      '/tags',
    ])
  })
})

describe('isEqualValue', () => {
  it('compares structurally', () => {
    expect(isEqualValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true)
    expect(isEqualValue({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(isEqualValue([1, 2], [2, 1])).toBe(false)
    expect(isEqualValue({ a: undefined }, { b: undefined })).toBe(false)
    expect(isEqualValue(1, '1')).toBe(false)
    expect(isEqualValue([], {})).toBe(false)
    expect(isEqualValue(NaN, NaN)).toBe(true)
    expect(isEqualValue(null, {})).toBe(false)
  })
})
