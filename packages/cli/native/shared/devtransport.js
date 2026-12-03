// wear.js developer-tools transport (development builds with a channel only).
;(function (global) {
  'use strict'
  global.__wearDevtoolsTransport = {
    post: function (json) {
      __wearHost('devchannel.post', json)
    },
  }
})(globalThis)
