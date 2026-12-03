import { RunQueue } from './runqueue'
import type { RunContext, Timers } from './runqueue'

/** Timers that fire only when the test says so. */
const manualTimers = () => {
  let next = 0
  const pending = new Map<number, { callback: () => void; ms: number }>()
  const timers: Timers = {
    set: (callback, ms) => {
      pending.set(++next, { callback, ms })
      return next
    },
    clear: handle => void pending.delete(handle as number),
  }
  const fire = (): void => {
    const all = [...pending.values()]
    pending.clear()
    all.forEach(timer => timer.callback())
  }
  return { timers, pending, fire }
}

/** A job the test finishes by hand. */
const deferred = () => {
  let finish: () => void = () => undefined
  const done = new Promise<void>(resolve => {
    finish = resolve
  })
  return { done, finish }
}

const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

describe('RunQueue', () => {
  it('waits for the delay, and a newer request for the key replaces a waiting one', async () => {
    const { timers, pending, fire } = manualTimers()
    const queue = new RunQueue(400, timers)
    const runs: string[] = []
    queue.request('a', async () => void runs.push('first'))
    queue.request('a', async () => void runs.push('second'))
    expect(pending.size).toBe(1)
    expect([...pending.values()][0].ms).toBe(400)
    expect(runs).toEqual([])
    fire()
    await queue.whenIdle()
    expect(runs).toEqual(['second'])
  })

  it('runs one job at a time, in the order the requests settle', async () => {
    const { timers, fire } = manualTimers()
    const queue = new RunQueue(0, timers)
    const events: string[] = []
    const a = deferred()
    queue.request('a', async () => {
      events.push('a start')
      await a.done
      events.push('a end')
    })
    queue.request('b', async () => void events.push('b'))
    fire()
    await flush()
    expect(events).toEqual(['a start'])
    a.finish()
    await queue.whenIdle()
    expect(events).toEqual(['a start', 'a end', 'b'])
  })

  it('marks a running job stale when a newer request comes in, and runs the newer one after', async () => {
    const { timers, fire } = manualTimers()
    const queue = new RunQueue(0, timers)
    const first = deferred()
    const seen: boolean[] = []
    let context: RunContext | undefined
    queue.request('a', async ctx => {
      context = ctx
      await first.done
      seen.push(ctx.isStale())
    })
    fire()
    await flush()
    expect(context?.isStale()).toBe(false)
    queue.request('a', async ctx => void seen.push(ctx.isStale()))
    expect(context?.isStale()).toBe(true)
    first.finish()
    await flush()
    fire()
    await queue.whenIdle()
    expect(seen).toEqual([true, false])
  })

  it('a request for another key does not make a job stale', async () => {
    const { timers, fire } = manualTimers()
    const queue = new RunQueue(0, timers)
    const first = deferred()
    let context: RunContext | undefined
    queue.request('a', async ctx => {
      context = ctx
      await first.done
    })
    fire()
    await flush()
    queue.request('b', async () => undefined)
    expect(context?.isStale()).toBe(false)
    first.finish()
    fire()
    await queue.whenIdle()
  })

  it('keeps going after a job that throws', async () => {
    const { timers, fire } = manualTimers()
    const queue = new RunQueue(0, timers)
    const runs: string[] = []
    queue.request('a', async () => {
      throw new Error('boom')
    })
    queue.request('b', async () => void runs.push('b'))
    fire()
    await queue.whenIdle()
    expect(runs).toEqual(['b'])
  })

  it('drops waiting requests on dispose, and marks a running job stale', async () => {
    const { timers, pending, fire } = manualTimers()
    const queue = new RunQueue(0, timers)
    const first = deferred()
    let context: RunContext | undefined
    queue.request('a', async ctx => {
      context = ctx
      await first.done
    })
    fire()
    await flush()
    queue.request('b', async () => {
      throw new Error('must not run')
    })
    queue.dispose()
    expect(pending.size).toBe(0)
    expect(context?.isStale()).toBe(true)
    first.finish()
    await queue.whenIdle()
    queue.request('c', async () => {
      throw new Error('must not run')
    })
    expect(pending.size).toBe(0)
  })

  it('is idle at once when nothing was requested', async () => {
    await expect(new RunQueue(0).whenIdle()).resolves.toBeUndefined()
  })
})
