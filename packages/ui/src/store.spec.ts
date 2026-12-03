import { Store } from './store'

describe('Store', () => {
  it('notifies every subscriber when one throws, then throws the first error', () => {
    const store = new Store({ n: 0 })
    const seen: string[] = []
    store.subscribe(() => {
      seen.push('first')
      throw new Error('first failed')
    })
    store.subscribe(() => {
      seen.push('second')
      throw new Error('second failed')
    })
    store.subscribe(() => seen.push('third'))
    expect(() => store.set({ n: 1 })).toThrow('first failed')
    expect(seen).toEqual(['first', 'second', 'third'])
    expect(store.get().n).toBe(1)
  })
})
