# Haptics reference

The details of `@wearjs/plugin-haptics`. The signatures are in the
[API reference](../../../docs/api/plugin-haptics.md).

Haptic feedback on the watch. With this package in the app's
`dependencies`, each shell registers the native handler by default
(`capabilities.haptics`); the handler is in the package's `native/` folder.

## Types

`success | warning | failure | click | start | stop` — mapped to
`WKHapticType` on watchOS and predefined `VibrationEffect`s on Wear OS.
The dev fallback records plays for tests.

## Native handler contract

| Method | Args                         | Result |
| ------ | ---------------------------- | ------ |
| `play` | `{ "type": "<HapticType>" }` | —      |

## Failure table

`HAPTICS_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-haptics/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(HAPTICS_FAILURES, id)`.
