# @wearjs/core

The runtime of [wear.js](https://github.com/Cgisu/wearjs): platform detection, plugin registration,
typed errors and the bridge to the native app.

## Install

```sh
npm install @wearjs/core@next
```

## Usage

```ts
import { createBridgePlugin, getPlatform, registerPlugin, WearError } from '@wearjs/core'

getPlatform() // 'watchos' | 'wearos' | 'dev'

interface BatteryPlugin {
  getLevel(): Promise<{ level: number }>
}

const bridge = createBridgePlugin('Battery')
const native = (): BatteryPlugin => ({ getLevel: () => bridge.call('getLevel') })

export const Battery = registerPlugin<BatteryPlugin>('Battery', {
  watchos: native,
  wearos: native,
  dev: { getLevel: async () => ({ level: 1 }) },
})

try {
  await Battery.getLevel()
} catch (error) {
  if (error instanceof WearError) console.log(error.code) // e.g. 'UNAVAILABLE'
}
```

The `watchos` and `wearos` factories must be synchronous. The `dev` implementation runs in Node and
browsers, never on a watch.

## Documentation

- [Writing a native plugin](../../docs/guide/plugins.md#writing-a-native-plugin)
- [Handling plugin errors](../../docs/guide/plugins.md#handling-plugin-errors)
- [API](../../docs/api/core.md)

## License

MIT
