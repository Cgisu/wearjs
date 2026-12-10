/**
 * The contract app (packages/cli/conformance/apps/contract) driven the way an
 * app's own scenario drives it: steps that await their actions, the virtual
 * clock and the seeded generator as the app reads them, the app's state
 * from the developer-tools hook, the screen as text, answers given one per
 * call, a held call answered after time has passed, data kept across a
 * relaunch, and open requests while the app runs and at a relaunch, before
 * and after the first render. The file goes through the stages of a device bundle, so its
 * `async` steps reach every engine lowered to ES5.
 */

interface Node {
  type: string
  value?: unknown
  [prop: string]: unknown
}

interface Call {
  plugin: string
  method: string
  args: Record<string, unknown>
}

interface Step {
  dev(): boolean
  now(): number
  screen(): { title?: string }
  renders(): { screen: { title?: string } }[]
  depth(): number
  tree(): string
  text(): string[]
  get(type: string, match?: string): Node
  find(type: string, match?: string): Node | undefined
  calls(key?: string): Call[]
  state(): unknown
  tap(node: Node): Promise<void>
  select(node: Node, id: string): Promise<void>
  back(): Promise<void>
  event(plugin: string, name: string, data: unknown): Promise<void>
  phase(name: string): Promise<void>
  dim(details?: { updates?: string; burnIn?: boolean; lowBit?: boolean }): Promise<void>
  advance(ms: number): Promise<void>
  answer(call: Call, answer: unknown): Promise<void>
  open(request: Record<string, unknown>): Promise<void>
  relaunch(options?: { open?: Record<string, unknown>; late?: boolean }): Promise<void>
  keep(name: string, value: unknown): void
  kept(name: string): unknown
  note(name: string, value: unknown): void
  snapshot(name: string): void
  equal(actual: unknown, expected: unknown, message?: string): void
}

declare const __scenario: (definition: {
  name: string
  clock: number
  seed: number
  plugins: Record<string, unknown>
  unrecorded: string[]
  steps: ((t: Step) => Promise<void>)[]
}) => void

const run = (t: Step, name: string): Promise<void> => t.event('Contract', 'run', { case: name })

__scenario({
  name: 'kit',
  clock: 1767323045000,
  seed: 7,
  plugins: {
    'Contract.report': (args: { name: string; value?: unknown }, t: Step) => {
      t.note(args.name, args.value === undefined ? null : args.value)
      return { ok: {} }
    },
    // One answer per call, the last one repeated.
    'Contract.echo': [{ ok: { echoed: 'first' } }, { ok: { echoed: 'then' } }],
    'Contract.never': { hold: true },
  },
  unrecorded: ['Contract.report'],
  steps: [
    async t => {
      t.equal(t.screen().title, 'Contract')
      t.note('tree', t.tree())
      await t.tap(t.get('button', 'Add'))
      t.equal(t.get('metric', 'Count').value, '1')
      if (t.dev()) t.equal(t.state(), { count: 1, picked: '' })

      // The clock moves only when the scenario advances it.
      await run(t, 'clock')
      t.note('stepNow', t.now())
      await t.advance(1500)
      await run(t, 'clock')

      await run(t, 'resolve')
      await run(t, 'resolve')
      await run(t, 'resolve')

      // A held call is answered after time has passed.
      await run(t, 'held')
      t.equal(t.calls('Contract.never').length, 1)
      await t.advance(100)
      await t.answer(t.calls('Contract.never')[0], { ok: { late: true } })

      t.keep('count', t.get('metric', 'Count').value)
      t.snapshot('home')
      await t.select(t.get('list'), 'two')
      t.equal(t.depth(), 1)
      // The first phase is where the app starts from; the screen dims and the
      // app leaves `active`, which saves the snapshot.
      await t.phase('active')
      await t.dim()
      await t.phase('background')
      await t.relaunch()
    },
    async t => {
      // A new engine: the snapshot the app saved, and what the last step kept.
      t.equal(t.kept('count'), '1')
      t.equal(t.screen().title, 'Detail two')
      await run(t, 'clock')
      await t.back()
      t.equal(t.get('metric', 'Count').value, t.kept('count'))
      t.note('texts', t.text())
      t.equal(t.find('button', 'Remove'), undefined)

      // While the app runs, a request pushes its screen; the same request
      // again changes nothing, and other params replace the top screen.
      await t.open({ route: 'detail', params: { id: 'one' } })
      t.equal(t.screen().title, 'Detail one')
      t.equal(t.depth(), 1)
      const shown = t.renders().length
      await t.open({ route: 'detail', params: { id: 'one' } })
      t.equal(t.renders().length, shown)
      await t.open({ route: 'detail', params: { id: 'two' }, detail: { from: 'kit' } })
      t.equal(t.screen().title, 'Detail two')
      t.equal(t.depth(), 1)
      // Dropped, each with a warning line: home declares no open, the
      // detail screen refuses an id it does not know, and a request of
      // another version.
      await t.open({ route: 'home' })
      await t.open({ route: 'detail', params: { id: 'three' } })
      await t.open({ v: 2, route: 'detail', params: { id: 'one' } })
      t.equal(t.screen().title, 'Detail two')
      await t.phase('active')
      await t.phase('background')
      await t.relaunch({ open: { route: 'detail', params: { id: 'one' } } })
    },
    async t => {
      // The request wins over the restored screen (Detail two): the first
      // render is its screen, with home below it and the state kept.
      t.equal(t.renders().length, 1)
      t.equal(t.screen().title, 'Detail one')
      t.equal(t.depth(), 1)
      t.equal(t.calls('Ui.seedLevels').length, 1)
      await t.back()
      t.equal(t.get('metric', 'Count').value, t.kept('count'))
      await t.select(t.get('list'), 'two')
      await t.phase('active')
      await t.phase('background')
      await t.relaunch({ open: { route: 'detail', params: { id: 'one' } }, late: true })
    },
    async t => {
      // The request comes after the first render, the restored screen: it
      // still replaces the restored stack, as nothing was done since.
      t.equal(t.renders()[0].screen.title, 'Detail two')
      t.equal(t.screen().title, 'Detail one')
      t.equal(t.depth(), 1)
      await t.back()
      t.equal(t.depth(), 0)
    },
  ],
})
