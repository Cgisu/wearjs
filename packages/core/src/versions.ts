/**
 * The protocol versions of this release. A script and a shell, and a running
 * app and its tools, work together only when their numbers are equal.
 *
 * - `bridge`: the plugin bridge: the host funnel, `postMessage`,
 *   `__wearNativeResponse`, `__wearNativeEvent` and the entry points of
 *   bootstrap.js. An added entry point or `Ui` method that the side which
 *   does not know it ignores (an older shell answers `NOT_IMPLEMENTED`, an
 *   older script never calls it) does not move the number.
 * - `schema`: the render-tree payload (`@wearjs/ui` schema).
 * - `devtools`: the developer-tools event and command stream, and the
 *   device hello.
 */
export const WEAR_VERSIONS = { bridge: 2, schema: 1, devtools: 1 } as const
