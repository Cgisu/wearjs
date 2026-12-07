/**
 * Compile-time test for typed routes. This file is never run and never
 * shipped — it is excluded from the build and checked by `pnpm typecheck`
 * (tsconfig.typecheck.json). The `@ts-expect-error` lines are the assertions:
 * if the type they guard stops being an error, tsc reports the directive as
 * unused and the check fails. It imports the public barrel so it exercises the
 * types a consumer actually sees.
 */
import { defineApp, WScreen as screen, WMetric as metric } from './index'
import type { AppPhase, DisplayDetails, GuardResult } from './index'

interface Routes {
  home: undefined
  detail: { workout: string }
  settings: undefined
}

interface State {
  n: number
}

export const typedApp = defineApp<State, Routes>({
  state: { n: 0 },
  screens: {
    home: ({ navigate }) => {
      navigate('detail', { workout: 'run' }) // ok
      navigate('home') // ok — param-less route
      // @ts-expect-error missing required params
      navigate('detail')
      // @ts-expect-error wrong param type
      navigate('detail', { workout: 5 })
      // @ts-expect-error unknown screen id
      navigate('nope', {})
      // @ts-expect-error params passed to a param-less route
      navigate('home', { x: 1 })
      return screen({ title: 'Home', body: [] })
    },
    detail: ({ params }) => {
      const w: string = params.workout // params.workout is typed string
      // @ts-expect-error param not declared on this route
      void params.nope
      return screen({ title: 'Detail', body: [metric({ label: 'W', value: w })] })
    },
    settings: {
      // Redirect target is checked against the routes map.
      canEnter: ({ state }): GuardResult<Routes> => {
        if (state.n < 0) {
          // @ts-expect-error redirect target must be a known screen id
          return { redirect: 'nope' }
        }
        return state.n > 0 ? { redirect: 'home' } : true
      },
      render: () => screen({ title: 'Settings', body: [] }),
    },
  },
})

// Backward compatibility: untyped defineApp keeps params untyped (unknown) and
// navigate permissive — existing apps compile unchanged.
export const untypedApp = defineApp<State>({
  state: { n: 0 },
  screens: {
    home: ({ navigate }) => {
      navigate('anywhere', { any: 1 }) // ok
      navigate('anywhere') // ok
      return screen({ title: 'H', body: [] })
    },
    other: ({ params }) => {
      const x: unknown = params.whatever // untyped params -> unknown
      return screen({ title: 'O', body: [metric({ label: 'x', value: String(x) })] })
    },
  },
})

// App hooks: the context is typed against the app's state and routes.
export const hookedApp = defineApp<State, Routes>({
  state: { n: 0 },
  restore: { maxAgeSeconds: 120 },
  onPause: ({ state, phase, set, getState, navigate, back }) => {
    const n: number = state.n
    const p: AppPhase = phase
    set({ n: n + 1 })
    navigate('detail', { workout: p })
    // @ts-expect-error unknown route
    navigate('nowhere')
    // @ts-expect-error missing params
    navigate('detail')
    // @ts-expect-error unknown state key
    set({ missing: 1 })
    set(current => ({ n: current.n + 1 }))
    // @ts-expect-error an updater returns known keys only
    set(() => ({ missing: 1 }))
    const now: number = getState().n
    void now
    back()
  },
  onResume: () => undefined,
  screens: {
    home: () => screen({ body: [] }),
    detail: () => screen({ body: [] }),
    settings: () => screen({ body: [] }),
  },
})

// Display hooks: the details are typed, and onWake takes no details.
export const dimmingApp = defineApp<State, Routes>({
  state: { n: 0 },
  onDim: ({ phase, set }, details) => {
    const p: AppPhase = phase
    const updates: 'minute' | 'second' = details.updates
    const flags: boolean = details.burnIn && details.lowBit
    void p
    void flags
    set({ n: updates === 'second' ? 1 : 0 })
    // @ts-expect-error not a field of the details
    void details.state
  },
  onWake: ({ set }) => set({ n: 0 }),
  screens: {
    home: () => screen({ body: [] }),
    detail: () => screen({ body: [] }),
    settings: () => screen({ body: [] }),
  },
})

export const wakeWithDetails = defineApp<State, Routes>({
  state: { n: 0 },
  // @ts-expect-error onWake receives no details
  onWake: (_ctx: unknown, details: DisplayDetails) => void details,
  screens: {
    home: () => screen({ body: [] }),
    detail: () => screen({ body: [] }),
    settings: () => screen({ body: [] }),
  },
})

export const restoreTrue = defineApp<State, Routes>({
  state: { n: 0 },
  restore: true,
  screens: {
    home: () => screen({ body: [] }),
    detail: () => screen({ body: [] }),
    settings: () => screen({ body: [] }),
  },
})

export const badRestore = defineApp<State, Routes>({
  state: { n: 0 },
  // @ts-expect-error the window is a number of seconds
  restore: { maxAgeSeconds: '10' },
  screens: {
    home: () => screen({ body: [] }),
    detail: () => screen({ body: [] }),
    settings: () => screen({ body: [] }),
  },
})

// The app object: typed navigate, getState, and setState with an updater.
typedApp.navigate('detail', { workout: 'swim' })
typedApp.navigate('settings')
// @ts-expect-error missing required params
typedApp.navigate('detail')
// @ts-expect-error unknown screen id
typedApp.navigate('nope')
// @ts-expect-error params passed to a param-less route
typedApp.navigate('home', { x: 1 })
untypedApp.navigate('anywhere', { any: 1 })
typedApp.setState(state => ({ n: state.n + 1 }))
// @ts-expect-error unknown state key
typedApp.setState({ missing: 1 })
export const current: number = typedApp.getState().n
