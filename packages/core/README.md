# @wearjs/core

The wear.js runtime: platform detection, the cross-platform plugin registry,
and the native bridge used by the watchOS and Wear OS host shells.

wear.js is a JavaScript runtime for smartwatch apps.

## Install

```sh
npm install @wearjs/core@next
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

Keep the `watchos` and `wearos` factories synchronous: on a watch the
implementation is resolved at registration rather than lazily on first call
(the Rhino engine of Wear OS has no `Proxy`), and an async factory is
rejected. Every method returns a promise, a synchronous throw becomes a
rejection, and the plugin can be awaited. A missing implementation is found at
import on a watch and at the first call in development. The `dev` entry keeps
the same code running in node and browsers during development and testing; a
watch never runs it, and a plugin with only a `dev` entry throws
`NOT_IMPLEMENTED` at registration there. Pass `{ fallback }` as the third
argument to run a JavaScript implementation on a platform without its own
entry.

## Errors

Everything wear.js rejects with is a `WearError`: `code` tells the reason
(`CANCELLED`, `PERMISSION_DENIED`, `UNAVAILABLE`, `DISABLED`,
`NOT_IMPLEMENTED`, `INVALID_ARGUMENT`, `TIMEOUT`, `NATIVE_ERROR`, …) and
`plugin` and `method` name the call. `instanceof WearError` holds in the
ES5 bundle `wear sync` makes, too.

```ts
import { WearError } from '@wearjs/core'

try {
  await Battery.getLevel()
} catch (error) {
  if (error instanceof WearError && error.code === 'DISABLED') {
    // the capability is off in wear.config.json
  }
}
```

## Writing a plugin

`createBridgePlugin(name)` is the bridge as one plugin sees it: `call(method,
args, options)` rejects with a `WearError` that names the call, `on(event,
listener)` listens to the plugin's native events, and `pullQueue` takes what
the shell holds until the script asks for it. `invalidArgument(message)`
rejects an argument with `INVALID_ARGUMENT`, and `utf8Length` counts the
bytes of a payload where the watch engines have no `TextEncoder`.
`defineFailures(plugin, specs)` is a plugin's failure table: each failure's
code and message, which the native handlers send unchanged, and
`table.error(id, params)` builds the `WearError` of an entry.
`describePlugin({ failures, capability, denials })`, called inside a
`__WEAR_DEV__` check, tells the developer tools about the plugin, which can
then answer its calls as a shell would (`setPluginAnswer`): with one of its
failures, a failure of the shell, or every permission of a permission
request denied.

`WEAR_VERSIONS` holds the protocol versions of the release: the bridge, the
render-tree schema and the developer tools. The shell declares its bridge
version on its bridge object; when it differs from `BRIDGE_VERSION`, the
bridge is not created, the shell is told so that it shows its mismatch
screen, and the start fails with `INCOMPATIBLE_SHELL`. `getBridgeInfo()`
reports the version of the runtime and of the shell.

## License

MIT
