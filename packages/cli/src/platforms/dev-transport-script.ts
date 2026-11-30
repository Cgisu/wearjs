/**
 * Evaluated in the engine after the bootstrap script, only in a development
 * build that has a channel to the dev server. It defines the transport the
 * developer-tools hook of @wearjs/core looks for and hands each batch to the
 * shell through the host funnel. Shared by the watchOS and Wear OS shells.
 *
 * Both engines run ES5 here (no Proxy), so the script stays ES5, and it holds
 * no `$`, backslash or triple quote because shells embed it in string literals.
 */
export const devTransportScript = `// wear.js developer-tools transport (development builds with a channel only).
;(function (global) {
  'use strict'
  global.__wearDevtoolsTransport = {
    post: function (json) {
      __wearHost('devchannel.post', json)
    },
  }
})(globalThis)
`
