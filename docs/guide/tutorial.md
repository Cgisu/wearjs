# Tutorial: a workout tracker

This tutorial builds one small app from an empty folder: a home screen that lists workouts, a detail screen that receives the chosen workout as a route parameter, a wearx store that counts finished workouts, storage that keeps the count between launches, a haptic when a workout is finished, a theme, and a scenario that drives it without a watch. The finished app is [`examples/workouts`](../../examples/workouts/README.md). Each step shows the complete content of every file it changes, and the next step replaces those files. A test runs every step and checks that the last one is identical to the example.

The packages are not on npm yet (see [Getting started](getting-started.md#install)). The steps assume they can be installed by name; inside this repository, run the finished example instead.

## Step 1: create the project

Make a folder, write its `package.json`, install the dependencies, and let `wear init` write the configuration and a starter app.

```json file=package.json
{
  "name": "wearjs-example-workouts",
  "version": "0.0.0",
  "private": true,
  "description": "A small workout tracker built with wear.js",
  "scripts": {
    "dev": "wear dev",
    "sync": "wear sync"
  },
  "dependencies": {
    "@wearjs/core": "^0.1.0-alpha.1",
    "@wearjs/plugin-haptics": "^0.1.0-alpha.1",
    "@wearjs/plugin-storage": "^0.1.0-alpha.1",
    "@wearjs/ui": "^0.1.0-alpha.1",
    "@wearjs/wearx": "^0.1.0-alpha.1"
  },
  "devDependencies": {
    "@wearjs/cli": "^0.1.0-alpha.1"
  }
}
```

```sh
mkdir workouts && cd workouts
# write package.json as above, then:
npm install
npx wear init "Workouts" com.example.workouts
```

`wear init` creates three files: the configuration, the starter app, and `app/app.scenario.js`, a scenario of the starter that step 8 replaces.

```json file=wear.config.json
{
  "$schema": "./node_modules/@wearjs/cli/schema/wear.config.schema.json",
  "appId": "com.example.workouts",
  "appName": "Workouts",
  "appDir": "app"
}
```

```js file=app/app.js
import { defineApp, WScreen, WMetric, WList, WButton, WProgressRing } from '@wearjs/ui'

const app = defineApp({
  state: {
    heartRate: 72,
    goal: 0.65,
  },
  screens: {
    home: ({ state, navigate }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WMetric({ label: 'Heart rate', value: state.heartRate, unit: 'bpm', color: 'accent' }),
          WProgressRing({ value: state.goal, label: 'Daily goal', color: 'positive' }),
          WList({
            items: [
              { id: 'run', label: 'Outdoor Run' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            // Hand the tapped workout to the detail screen as a route param —
            // no need to stash it in global state.
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params }) =>
      WScreen({
        title: 'Workout',
        body: [
          WMetric({ label: 'Selected', value: params.workout ?? '-' }),
          WButton({ label: 'Done', onTap: () => app.back(), role: 'primary' }),
        ],
      }),
  },
})

app.start()
```

<!-- expect: Workouts -->

Run `npx wear dev` to see it in a browser (see [Developer tools](developer-tools.md)). The rest of the tutorial replaces `app/app.js`.

## Step 2: the home screen

Put the data in its own module, and draw the home screen from it. The toggle shows screen state: `set` merges into the app state and the screen renders again.

```js file=app/workouts.js
export const WORKOUTS = [
  { id: 'run', label: 'Outdoor Run', detail: '5 km' },
  { id: 'swim', label: 'Pool Swim', detail: '20 min' },
  { id: 'yoga', label: 'Yoga', detail: '30 min' },
]
```

```js file=app/app.js
import { defineApp, WScreen, WToggle, WList } from '@wearjs/ui'
import { WORKOUTS } from './workouts'

const app = defineApp({
  state: { details: true },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WToggle({
            label: 'Show details',
            value: state.details,
            onChange: details => set({ details }),
          }),
          WList({
            items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
          }),
        ],
      }),
  },
})

app.start()
```

<!-- expect: Workouts -->

## Step 3: a detail screen with a route parameter

`navigate('detail', { workout: id })` pushes the detail screen and hands it `params`. The system back gesture and `back()` pop it.

```js file=app/app.js
import { defineApp, WScreen, WToggle, WList, WText, WButton } from '@wearjs/ui'
import { WORKOUTS } from './workouts'

const app = defineApp({
  state: { details: true },
  screens: {
    home: ({ state, set, navigate }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WToggle({
            label: 'Show details',
            value: state.details,
            onChange: details => set({ details }),
          }),
          WList({
            items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params, back }) => {
      const workout = WORKOUTS.find(w => w.id === params.workout)
      if (!workout) {
        return WScreen({
          title: 'Workout',
          body: [WText('Unknown workout', { color: 'critical' })],
        })
      }
      return WScreen({
        title: workout.label,
        body: [
          WText(workout.detail, { role: 'caption', color: 'muted' }),
          WButton({ label: 'Done', role: 'primary', onTap: () => back() }),
        ],
      })
    },
  },
})

app.start()
```

<!-- expect: Workouts -->

## Step 4: a wearx store

State that several screens read belongs in a store. `log` holds the ids of the finished workouts; `count` is derived from it. A screen that reads a store with `select` or `computed` renders again when the store changes.

```js file=app/workouts.js
export const GOAL = 3

export const WORKOUTS = [
  { id: 'run', label: 'Outdoor Run', detail: '5 km' },
  { id: 'swim', label: 'Pool Swim', detail: '20 min' },
  { id: 'yoga', label: 'Yoga', detail: '30 min' },
]
```

```js file=app/store.js
import { createStore } from '@wearjs/wearx'

export const log = createStore({
  name: 'log',
  state: { done: [] },
  computed: {
    count: state => state.done.length,
  },
  actions: {
    finish(set, id) {
      set(state => ({ done: [...state.done, id] }))
    },
    replace(set, done) {
      set({ done })
    },
  },
})
```

```js file=app/app.js
import {
  defineApp,
  WScreen,
  WMetric,
  WProgressRing,
  WToggle,
  WList,
  WText,
  WButton,
} from '@wearjs/ui'
import { GOAL, WORKOUTS } from './workouts'
import { log } from './store'

const app = defineApp({
  state: { details: true },
  screens: {
    home: ({ state, set, navigate }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WMetric({ label: 'Done', value: log.computed.count, unit: 'workouts' }),
          WProgressRing({ value: log.computed.count / GOAL, label: 'Goal', color: 'positive' }),
          WToggle({
            label: 'Show details',
            value: state.details,
            onChange: details => set({ details }),
          }),
          WList({
            items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params, back }) => {
      const workout = WORKOUTS.find(w => w.id === params.workout)
      if (!workout) {
        return WScreen({
          title: 'Workout',
          body: [WText('Unknown workout', { color: 'critical' })],
        })
      }
      const times = log.select(state => state.done.filter(id => id === workout.id).length)
      return WScreen({
        title: workout.label,
        body: [
          WText(workout.detail, { role: 'caption', color: 'muted' }),
          WMetric({ label: 'Done', value: times, unit: times === 1 ? 'time' : 'times' }),
          WButton({
            label: 'Finish',
            role: 'primary',
            onTap: () => {
              log.actions.finish(workout.id)
              back()
            },
          }),
        ],
      })
    },
  },
})

app.start()
```

<!-- expect: Workouts -->

The Finish handler writes the store and goes back. The two changes reach the screen as one render.

## Step 5: storage

`@wearjs/plugin-storage` keeps strings under keys. `whenever` saves the list when it changes, and `restore` loads it. Calling `restore` from the home screen's `onEnter` means the screen is drawn first and draws again when the saved list arrives. Storage is on by default when its package is a dependency (`capabilities.storage`), so `wear.config.json` does not change.

```js file=app/store.js
import { createStore } from '@wearjs/wearx'
import { Storage } from '@wearjs/plugin-storage'

const KEY = 'workouts.done'

export const log = createStore({
  name: 'log',
  state: { done: [] },
  computed: {
    count: state => state.done.length,
  },
  actions: {
    finish(set, id) {
      set(state => ({ done: [...state.done, id] }))
    },
    replace(set, done) {
      set({ done })
    },
  },
})

// Keep storage in step with the store.
log.whenever(
  state => state.done,
  done => {
    Storage.set({ key: KEY, value: JSON.stringify(done) }).catch(error => {
      console.error('save failed:', error.message)
    })
  },
)

// Load what an earlier session saved.
export async function restore() {
  try {
    const { value } = await Storage.get({ key: KEY })
    if (value) {
      log.actions.replace(JSON.parse(value))
    }
  } catch (error) {
    console.error('restore failed:', error.message)
  }
}
```

A screen that has a lifecycle hook is written as an object with `render`.

```js file=app/app.js
import {
  defineApp,
  WScreen,
  WMetric,
  WProgressRing,
  WToggle,
  WList,
  WText,
  WButton,
} from '@wearjs/ui'
import { GOAL, WORKOUTS } from './workouts'
import { log, restore } from './store'

const app = defineApp({
  state: { details: true },
  screens: {
    home: {
      render: ({ state, set, navigate }) =>
        WScreen({
          title: 'Workouts',
          body: [
            WMetric({ label: 'Done', value: log.computed.count, unit: 'workouts' }),
            WProgressRing({ value: log.computed.count / GOAL, label: 'Goal', color: 'positive' }),
            WToggle({
              label: 'Show details',
              value: state.details,
              onChange: details => set({ details }),
            }),
            WList({
              items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
              onSelect: id => navigate('detail', { workout: id }),
            }),
          ],
        }),
      onEnter: () => restore(),
    },
    detail: ({ params, back }) => {
      const workout = WORKOUTS.find(w => w.id === params.workout)
      if (!workout) {
        return WScreen({
          title: 'Workout',
          body: [WText('Unknown workout', { color: 'critical' })],
        })
      }
      const times = log.select(state => state.done.filter(id => id === workout.id).length)
      return WScreen({
        title: workout.label,
        body: [
          WText(workout.detail, { role: 'caption', color: 'muted' }),
          WMetric({ label: 'Done', value: times, unit: times === 1 ? 'time' : 'times' }),
          WButton({
            label: 'Finish',
            role: 'primary',
            onTap: () => {
              log.actions.finish(workout.id)
              back()
            },
          }),
        ],
      })
    },
  },
})

app.start()
```

<!-- expect: Workouts -->

## Step 6: a haptic

`Haptics.play` is asynchronous and rejects when the native handler is missing, for example when `capabilities.haptics` is `false`. The helper below ignores that, so finishing a workout never depends on the vibration.

```js file=app/app.js
import {
  defineApp,
  WScreen,
  WMetric,
  WProgressRing,
  WToggle,
  WList,
  WText,
  WButton,
} from '@wearjs/ui'
import { Haptics } from '@wearjs/plugin-haptics'
import { GOAL, WORKOUTS } from './workouts'
import { log, restore } from './store'

// A missing haptic (the capability is off, or the watch cannot vibrate)
// must not break finishing a workout.
const celebrate = () => Haptics.play({ type: 'success' }).catch(() => undefined)

const app = defineApp({
  state: { details: true },
  screens: {
    home: {
      render: ({ state, set, navigate }) =>
        WScreen({
          title: 'Workouts',
          body: [
            WMetric({ label: 'Done', value: log.computed.count, unit: 'workouts' }),
            WProgressRing({ value: log.computed.count / GOAL, label: 'Goal', color: 'positive' }),
            WToggle({
              label: 'Show details',
              value: state.details,
              onChange: details => set({ details }),
            }),
            WList({
              items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
              onSelect: id => navigate('detail', { workout: id }),
            }),
          ],
        }),
      onEnter: () => restore(),
    },
    detail: ({ params, back }) => {
      const workout = WORKOUTS.find(w => w.id === params.workout)
      if (!workout) {
        return WScreen({
          title: 'Workout',
          body: [WText('Unknown workout', { color: 'critical' })],
        })
      }
      const times = log.select(state => state.done.filter(id => id === workout.id).length)
      return WScreen({
        title: workout.label,
        body: [
          WText(workout.detail, { role: 'caption', color: 'muted' }),
          WMetric({ label: 'Done', value: times, unit: times === 1 ? 'time' : 'times' }),
          WButton({
            label: 'Finish',
            role: 'primary',
            onTap: () => {
              log.actions.finish(workout.id)
              celebrate()
              back()
            },
          }),
        ],
      })
    },
  },
})

app.start()
```

<!-- expect: Workouts -->

## Step 7: a theme

`defineTheme` replaces the semantic colors for the whole app. Colors are validated and normalized to lowercase `#rrggbb`, so `#3C8` becomes `#33cc88`. Importing the module for its effect keeps the theme out of the screens.

```js file=app/theme.js
import { defineTheme } from '@wearjs/ui'

// Colors are normalized to lowercase #rrggbb.
defineTheme({ accent: '#FF6B35', positive: '#3C8' })
```

```js file=app/app.js
import {
  defineApp,
  WScreen,
  WMetric,
  WProgressRing,
  WToggle,
  WList,
  WText,
  WButton,
} from '@wearjs/ui'
import { Haptics } from '@wearjs/plugin-haptics'
import './theme'
import { GOAL, WORKOUTS } from './workouts'
import { log, restore } from './store'

// A missing haptic (the capability is off, or the watch cannot vibrate)
// must not break finishing a workout.
const celebrate = () => Haptics.play({ type: 'success' }).catch(() => undefined)

const app = defineApp({
  state: { details: true },
  screens: {
    home: {
      render: ({ state, set, navigate }) =>
        WScreen({
          title: 'Workouts',
          body: [
            WMetric({ label: 'Done', value: log.computed.count, unit: 'workouts' }),
            WProgressRing({ value: log.computed.count / GOAL, label: 'Goal', color: 'positive' }),
            WToggle({
              label: 'Show details',
              value: state.details,
              onChange: details => set({ details }),
            }),
            WList({
              items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
              onSelect: id => navigate('detail', { workout: id }),
            }),
          ],
        }),
      onEnter: () => restore(),
    },
    detail: ({ params, back }) => {
      const workout = WORKOUTS.find(w => w.id === params.workout)
      if (!workout) {
        return WScreen({
          title: 'Workout',
          body: [WText('Unknown workout', { color: 'critical' })],
        })
      }
      const times = log.select(state => state.done.filter(id => id === workout.id).length)
      return WScreen({
        title: workout.label,
        body: [
          WText(workout.detail, { role: 'caption', color: 'muted' }),
          WMetric({ label: 'Done', value: times, unit: times === 1 ? 'time' : 'times' }),
          WButton({
            label: 'Finish',
            role: 'primary',
            onTap: () => {
              log.actions.finish(workout.id)
              celebrate()
              back()
            },
          }),
        ],
      })
    },
  },
})

app.start()
```

<!-- expect: Workouts -->

## Step 8: a scenario

A scenario drives the app as a watch's shell does, on Node, without a watch: it taps, selects and reads the screen, and answers the app's plugin calls ([Testing](testing.md)). `npm test` runs it with `wear test`, once for each platform. Add the `test` script and `@wearjs/testing`:

```json file=package.json
{
  "name": "wearjs-example-workouts",
  "version": "0.0.0",
  "private": true,
  "description": "A small workout tracker built with wear.js",
  "scripts": {
    "dev": "wear dev",
    "sync": "wear sync",
    "test": "wear test"
  },
  "dependencies": {
    "@wearjs/core": "^0.1.0-alpha.1",
    "@wearjs/plugin-haptics": "^0.1.0-alpha.1",
    "@wearjs/plugin-storage": "^0.1.0-alpha.1",
    "@wearjs/ui": "^0.1.0-alpha.1",
    "@wearjs/wearx": "^0.1.0-alpha.1"
  },
  "devDependencies": {
    "@wearjs/cli": "^0.1.0-alpha.1",
    "@wearjs/testing": "^0.1.0-alpha.1"
  }
}
```

```js file=app/app.scenario.js
import { scenario, ok, fail } from '@wearjs/testing'
import { HAPTICS_FAILURES } from '@wearjs/plugin-haptics/failures'

// npm test runs this file with wear test: the app on Node, as the watch
// engines run it, once for each platform.
export default scenario({
  name: 'a finished workout is saved, also when the haptic fails',
  plugins: {
    'Storage.get': ok({ value: '["run"]' }),
    'Storage.set': ok(),
    'Haptics.play': fail(HAPTICS_FAILURES, 'unsupportedMethod'),
  },
  steps: [
    async t => {
      t.equal(t.screen().title, 'Workouts')
      t.equal(t.get('metric', 'Done').value, '1')
      await t.select(t.get('list'), 'swim')
      t.equal(t.screen().title, 'Pool Swim')
      await t.tap(t.get('button', 'Finish'))
      t.equal(t.depth(), 0)
      t.equal(t.get('metric', 'Done').value, '2')
      const saved = t.calls('Storage.set')
      t.equal(saved[saved.length - 1].args, { key: 'workouts.done', value: '["run","swim"]' })
      t.equal(t.calls('Haptics.play')[0].args, { type: 'success' })
    },
    async t => {
      // The toggle hides the details of each row.
      t.equal(t.get('list').items[0].detail !== undefined, true)
      await t.change(t.get('toggle', 'Show details'), 'false')
      t.equal(t.get('list').items[0].detail, undefined)
    },
  ],
})
```

The answers name every plugin call the app makes; a call without one fails the run. `Haptics.play` answers with an entry of the plugin's failure table, as a shell answers it, so the scenario checks that a failed haptic does not stop a workout from being saved.

<!-- expect: Workouts -->

This is the finished app. Its files are identical to the ones in [`examples/workouts`](../../examples/workouts/README.md).

## Run it

```sh
npm test
npx wear dev
npx wear add watchos
npx wear add wearos
npx wear run watchos
```

`npm test` runs the scenario on Node. `wear dev` runs the app in a browser preview. `wear add` writes the native projects and `wear run` builds, installs, and launches on a simulator or an emulator. The vendor tools they need are listed in [Getting started](getting-started.md#requirements).

## What the checks cover

- Each step renders payloads that pass `validatePayload`, and the last render is the home screen.
- The finished app is driven through list selection, the route parameter, back, the toggle, finishing a workout (store, haptic, storage, one render), a store change from outside a handler, and restoring saved data.
- The example is bundled with the same steps `wear sync` runs (bundle, lower to ES5, minify) for a Rhino Wear OS shell and run in a JavaScript context without `Proxy` and `Reflect`, as with Rhino.
- The example's scenario runs as `npm test` runs it, on each platform.
