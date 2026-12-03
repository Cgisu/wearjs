import { setErrorReporter } from '@wearjs/core'
import { MAX_RENDER_PASSES, promiseJob, RenderScheduler, type Defer } from './scheduler'

/** A target that records what it built and sent; `onBuild` runs inside a pass. */
const makeTarget = () => {
  const state = { n: 0 }
  const built: number[] = []
  const sent: number[] = []
  const target = {
    onBuild: (): void => undefined,
    fail: false,
    build: (): number | undefined => {
      built.push(state.n)
      target.onBuild()
      return target.fail ? undefined : state.n
    },
    commit: (value: number) => sent.push(value),
    screenId: () => 'home',
  }
  return { state, built, sent, target }
}

/** A defer that keeps jobs for the test to run, or to drop. */
const manualJobs = () => {
  const jobs: (() => void)[] = []
  const defer: Defer = job => jobs.push(job)
  const runAll = () => {
    for (const job of jobs.splice(0)) {
      job()
    }
  }
  return { jobs, defer, runAll }
}

afterEach(() => setErrorReporter())

describe('RenderScheduler', () => {
  it('renders once for every request made before its job runs', () => {
    const { state, sent, target } = makeTarget()
    const { defer, runAll } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    for (let n = 1; n <= 5; n++) {
      state.n = n
      scheduler.request()
    }
    expect(sent).toEqual([])
    runAll()
    expect(sent).toEqual([5])
  })

  it('still renders on the next request when a job is dropped', () => {
    const { state, sent, target } = makeTarget()
    const { jobs, defer, runAll } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    state.n = 1
    scheduler.request()
    // The engine lost its queue (a context replaced after a stopped script).
    jobs.splice(0)
    state.n = 2
    scheduler.request()
    runAll()
    expect(sent).toEqual([2])
  })

  it('queues promise jobs that run after the current code', async () => {
    const { state, sent, target } = makeTarget()
    const scheduler = new RenderScheduler(target, promiseJob)
    state.n = 1
    scheduler.request()
    state.n = 2
    scheduler.request()
    expect(sent).toEqual([])
    await Promise.resolve()
    expect(sent).toEqual([2])
  })

  it('discards a pass during which a render was requested, and runs the screen again', () => {
    const { state, built, sent, target } = makeTarget()
    const { jobs, defer } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    target.onBuild = () => {
      if (state.n < 3) {
        state.n++
        scheduler.request()
      }
    }
    scheduler.renderNow()
    expect(built).toEqual([0, 1, 2, 3])
    expect(sent).toEqual([3])
    // The requests were drawn by the last pass; their jobs find nothing to do.
    jobs.splice(0).forEach(job => job())
    expect(built).toEqual([0, 1, 2, 3])
    expect(sent).toEqual([3])
  })

  it('renders from the job of a request made after a render the engine stopped', () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const { state, sent, target } = makeTarget()
    const { defer, runAll } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    // An engine that stops a script skips its `finally` blocks, which leaves
    // the render marked as running (packages/cli has the end-to-end case).
    ;(scheduler as unknown as { rendering: boolean }).rendering = true
    state.n = 1
    scheduler.request()
    runAll()
    expect(sent).toEqual([1])
    expect((reporter.mock.calls[0][0] as Error).message).toBe(
      'a render did not return; the engine stopped it at its execution limit',
    )
  })

  it('stops after the last pass allowed, reports the loop once and sends that pass', () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const { state, built, sent, target } = makeTarget()
    const { jobs, defer } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    target.onBuild = () => {
      state.n++
      scheduler.request()
    }
    scheduler.renderNow()
    expect(built).toHaveLength(MAX_RENDER_PASSES)
    expect(sent).toEqual([MAX_RENDER_PASSES])
    expect(reporter).toHaveBeenCalledTimes(1)
    expect(reporter.mock.calls[0][1]).toBe('render of screen "home"')
    // The loop is not carried into the jobs of its requests.
    jobs.splice(0).forEach(job => job())
    expect(built).toHaveLength(MAX_RENDER_PASSES)
    expect(sent).toEqual([MAX_RENDER_PASSES])
  })

  it('sends nothing when the last pass failed', () => {
    const { sent, target } = makeTarget()
    const scheduler = new RenderScheduler(target, job => job())
    target.fail = true
    scheduler.renderNow()
    expect(sent).toEqual([])
  })

  it('holds the renders of an action until it returns, then renders once', () => {
    const { state, sent, target } = makeTarget()
    const { jobs, defer } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    scheduler.runAction(() => {
      state.n = 1
      scheduler.request()
      state.n = 2
      scheduler.request()
      expect(sent).toEqual([])
    })
    expect(sent).toEqual([2])
    expect(jobs).toEqual([])
    // An action that asks for nothing sends nothing.
    scheduler.runAction(() => undefined)
    expect(sent).toEqual([2])
  })

  it('draws a request made before an action at its end; the job then does nothing', () => {
    const { state, sent, target } = makeTarget()
    const { defer, runAll } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    state.n = 1
    scheduler.request()
    scheduler.runAction(() => {
      state.n = 2
    })
    expect(sent).toEqual([2])
    runAll()
    expect(sent).toEqual([2])
  })

  it('renders at the end of an action whose handler threw', () => {
    const { state, sent, target } = makeTarget()
    const scheduler = new RenderScheduler(target, job => job())
    expect(() =>
      scheduler.runAction(() => {
        state.n = 4
        scheduler.request()
        throw new Error('handler failed')
      }),
    ).toThrow('handler failed')
    expect(sent).toEqual([4])
  })

  it('reports what escapes a job instead of throwing it', () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const { target } = makeTarget()
    const { defer, runAll } = manualJobs()
    const scheduler = new RenderScheduler(
      {
        ...target,
        commit: () => {
          throw new Error('host failed')
        },
      },
      defer,
    )
    scheduler.request()
    expect(runAll).not.toThrow()
    expect((reporter.mock.calls[0][0] as Error).message).toBe('host failed')
  })

  it('leaves queued jobs nothing to do after a reset', () => {
    const { sent, target } = makeTarget()
    const { defer, runAll } = manualJobs()
    const scheduler = new RenderScheduler(target, defer)
    scheduler.request()
    scheduler.reset()
    runAll()
    expect(sent).toEqual([])
  })
})
