# @wearjs/testing

Scenarios that drive a wear.js watch app without a watch: the app's device bundle runs on Node, in
a context that lacks what the watch engine lacks, after the platform's bootstrap, with plugin calls
answered from tables, the clock and `Math.random` under the scenario's control, and the screens
readable as text.

```sh
npm install --save-dev @wearjs/testing@next
```

It needs `@wearjs/cli` and `@wearjs/core` of the same version.

## A scenario file

`app/app.scenario.js` (or `.ts`) runs inside the watch engine, beside the app, when `wear test`
runs it:

```js
import { scenario, ok } from '@wearjs/testing'

export default scenario({
  name: 'a workout is picked and saved',
  plugins: { 'Storage.get': ok({ value: null }), 'Storage.set': ok() },
  steps: [
    async t => {
      t.equal(t.screen().title, 'Workouts')
      await t.select(t.get('list'), 'swim')
      t.equal(t.depth(), 1)
    },
  ],
})
```

## In a test runner

```ts
import { launch } from '@wearjs/testing/node'
import { ok } from '@wearjs/testing'

const t = await launch({ plugins: { 'Storage.get': ok({ value: null }) } })
await t.select(t.get('list'), 'swim')
```

`runScenarioFile(path)` runs a scenario file and rejects with its failure; `scenarioFiles()` lists
the project's scenario files.

The guide's [Testing](../../docs/guide/testing.md) page describes the step object, the answers,
time, snapshots and `wear test`.

## License

MIT
