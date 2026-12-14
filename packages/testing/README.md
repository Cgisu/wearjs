# @wearjs/testing

Scenario tests for [wear.js](https://github.com/cgisu/wearjs) apps. A scenario runs the app's device
bundle on Node, answers its plugin calls, taps its controls and reads its screens.

## Install

```sh
npm install --save-dev @wearjs/testing@next
```

Requires `@wearjs/cli` and `@wearjs/core` of the same version.

## Usage

`app/app.scenario.js`, run with `npx wear test`:

```js
import { ok, scenario } from '@wearjs/testing'

export default scenario({
  name: 'a workout is picked',
  plugins: { 'Storage.get': ok({ value: null }) },
  steps: [
    async t => {
      t.equal(t.screen().title, 'Workouts')
      await t.select(t.get('list'), 'swim')
      t.equal(t.depth(), 1)
    },
  ],
})
```

In a test runner of your own:

```ts
import { ok } from '@wearjs/testing'
import { launch } from '@wearjs/testing/node'

const t = await launch({ plugins: { 'Storage.get': ok({ value: null }) } })
await t.select(t.get('list'), 'swim')
```

## Documentation

- [Testing](../../docs/guide/testing.md)
- [API](../../docs/api/testing.md)

## License

MIT
