# @wearjs/ui

UI components, app model and navigation for [wear.js](https://github.com/cgisu/wearjs).
Screens are drawn with SwiftUI on watchOS and Compose on Wear OS.

## Install

```sh
npm install @wearjs/ui@next
```

## Usage

```ts
import { defineApp, WButton, WMetric, WScreen } from '@wearjs/ui'

const app = defineApp({
  state: { count: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Counter',
        body: [
          WMetric({ label: 'Count', value: state.count }),
          WButton({ label: 'Add', role: 'primary', onTap: () => set({ count: state.count + 1 }) }),
        ],
      }),
  },
})

app.start()
```

## Components

| Group   | Components                                                                                 |
| ------- | ------------------------------------------------------------------------------------------ |
| Layout  | `WScreen` `WCard` `WStack` `WRow` `WSectionHeader` `WDivider` `WSpacer`                    |
| Content | `WText` `WMetric` `WProgressRing` `WIcon` `WImage`                                         |
| Input   | `WButton` `WList` `WToggle` `WSlider` `WStepper` `WChip` `WPicker` `WPickerGroup` `WInput` |

[REFERENCE.md](REFERENCE.md) lists every prop, role, color and icon.

## Documentation

- [The app model](../../docs/guide/app-model.md): navigation, lifecycle, restoring, opening at a screen
- [Building screens](../../docs/guide/screens.md): components, layout, themes
- [API](../../docs/api/ui.md)

## License

MIT
