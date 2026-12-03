# @wearjs/core

The wear.js runtime: platform detection, the cross-platform plugin registry,
and the native bridge used by the watchOS and Wear OS host shells.

wear.js lets you build a smartwatch app once in JavaScript and run it
natively on Apple Watch and Wear OS — the way Capacitor works for mobile,
adapted to platforms that have no web runtime at all.

## Install

```sh
npm install @wearjs/core
```

## Usage

```ts
import { getPlatform, registerPlugin } from '@wearjs/core'

getPlatform() // 'watchos' | 'wearos' | 'dev'

interface BatteryPlugin {
  getLevel(): Promise<{ level: number }>
}

export const Battery = registerPlugin<BatteryPlugin>('Battery', {
  watchos: () => new BridgeBattery(),
  wearos: () => new BridgeBattery(),
  dev: { getLevel: async () => ({ level: 1 }) },
})
```

Keep the `watchos` and `wearos` factories synchronous: on both watches the
implementation is resolved at registration rather than lazily on first call
(the Wear OS engine has no `Proxy`), and an async factory is rejected. Every
method returns a promise, a synchronous throw becomes a rejection, and the
plugin can be awaited. A missing implementation is found at import on a
watch and at the first call in development. The `dev` entry keeps the same
code running in node and browsers during development and testing.

## License

MIT
