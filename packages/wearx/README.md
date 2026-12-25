# @wearjs/wearx

State management for [wear.js](https://github.com/Cgisu/wearjs): stores with computed values and
actions. A screen re-renders when a value it read changes.

## Install

```sh
npm install @wearjs/wearx@next
```

## Usage

```ts
import { WMetric, WScreen } from '@wearjs/ui'
import { createStore } from '@wearjs/wearx'

export const session = createStore({
  state: { workoutId: undefined as string | undefined, hr: 0 },
  computed: {
    inWorkout: s => s.workoutId !== undefined,
  },
  actions: {
    startWorkout(set, id: string) {
      set({ workoutId: id })
    },
  },
})

// In a screen:
const home = () =>
  WScreen({
    title: 'Vitals',
    body: [WMetric({ label: 'Heart rate', value: session.select(s => s.hr), unit: 'bpm' })],
  })

// Anywhere:
session.actions.startWorkout('run')
session.setState({ hr: 88 })
```

| Member     | Description                                                     |
| ---------- | --------------------------------------------------------------- |
| `select`   | Read a value; a screen that reads it re-renders when it changes |
| `computed` | Values derived from the state                                   |
| `actions`  | Named functions that change the state                           |
| `getState` | The current state                                               |
| `setState` | Merge a change into the state                                   |
| `whenever` | Run a callback when a selected value changes                    |

Write new objects and arrays instead of changing them in place: wearx compares values with
`Object.is`.

## Documentation

- [State](../../docs/guide/state.md)
- [API](../../docs/api/wearx.md)

## License

MIT
