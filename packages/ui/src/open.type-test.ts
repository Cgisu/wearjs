/**
 * Compile-time test for open requests: the `open` declaration of a screen,
 * `onOpen` and `app.open`, typed against the routes map. Never run nor
 * shipped; checked by `pnpm typecheck`. Each `@ts-expect-error` line is an
 * assertion.
 */
import { defineApp, WScreen as screen } from './index'
import type { OpenOutcome, OpenPlace, OpenRequest, OpenVerdict } from './index'

interface Routes {
  home: undefined
  run: { id: string }
  summary: undefined
  maybe: { id: string } | undefined
}

interface State {
  runs: number
}

const view = () => screen({ title: 'S', body: [] })

export const app = defineApp<State, Routes>({
  state: { runs: 0 },
  screens: {
    home: view,
    run: {
      render: ({ params }) => screen({ title: params.id, body: [] }),
      // A function that returns the route's params, or undefined to refuse.
      open: raw => (typeof raw.id === 'string' ? { id: raw.id } : undefined),
    },
    summary: { render: view, open: true },
    maybe: { render: view, open: true },
  },
  onOpen(request, ctx) {
    const launch: boolean = request.launch
    void launch
    ctx.set({ runs: ctx.state.runs + 1 })
    // @ts-expect-error onOpen does not navigate; it returns the place
    void ctx.navigate
    if (request.route === 'run') {
      // The params of the route the request names.
      const id: string = request.params.id
      return { route: 'run', params: { id } }
    }
    if (request.route === undefined) {
      const run = request.detail.run
      return typeof run === 'string' ? { route: 'run', params: { id: run } } : false
    }
    return true
  },
})

export const screens = defineApp<State, Routes>({
  state: { runs: 0 },
  screens: {
    home: view,
    run: {
      render: view,
      // @ts-expect-error a route with params cannot be opened without them
      open: true,
    },
    summary: {
      render: view,
      // @ts-expect-error a route without params takes `true`
      open: () => ({ id: 'x' }),
    },
    maybe: {
      render: view,
      // @ts-expect-error the function returns the route's params
      open: () => ({ other: 1 }),
    },
  },
})

const opened: OpenOutcome = app.open({ route: 'run', params: { id: 'a' } })
void opened
app.open({ route: 'summary' })
app.open({ route: 'maybe' })
app.open({ route: 'run', params: { id: 'a' }, detail: { from: 'phone' } })
// @ts-expect-error the route's params are required
app.open({ route: 'run' })
// @ts-expect-error params of the wrong shape
app.open({ route: 'run', params: { id: 1 } })
// @ts-expect-error an unknown route
app.open({ route: 'nowhere' })

export const place: OpenPlace<Routes> = { route: 'summary' }
// @ts-expect-error a place of an unknown route
export const wrong: OpenPlace<Routes> = { route: 'nowhere' }
export const verdicts: OpenVerdict<Routes>[] = [undefined, true, false, place]

export function routeOf(request: OpenRequest<Routes>): string {
  if (request.route === 'run') {
    return request.params.id
  }
  // @ts-expect-error not a route of the map
  if (request.route === 'nowhere') return ''
  return request.route ?? 'none'
}

// Without a routes map, any route and any params.
export const untyped = defineApp<{ n: number }>({
  state: { n: 0 },
  screens: {
    home: view,
    detail: { render: view, open: raw => ({ id: String(raw.id) }) },
    plain: { render: view, open: true },
  },
  onOpen: request => (request.route === 'detail' ? undefined : { route: 'plain' }),
})
untyped.open({ route: 'anything', params: { x: 1 } })
