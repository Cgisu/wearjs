/**
 * The protocol versions of this release. A script and a shell, and a running
 * app and its tools, work together only when their numbers are equal.
 *
 * - `bridge`: the plugin bridge: the host funnel, `postMessage`,
 *   `__wearNativeResponse`, `__wearNativeEvent` and the entry points of
 *   bootstrap.js.
 * - `schema`: the render-tree payload (`@wearjs/ui` schema).
 * - `devtools`: the developer-tools event and command stream, and the
 *   device hello.
 */
export const WEAR_VERSIONS = { bridge: 2, schema: 1, devtools: 1 } as const
