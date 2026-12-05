// The JavaScript half of the fixture plugin: Echo.say({ text }) through the bridge.
const { createBridgePlugin, registerPlugin } = require('@wearjs/core')

class BridgeEcho {
  constructor() {
    this.native = createBridgePlugin('Echo')
  }

  say(options) {
    return this.native.call('say', options)
  }
}

exports.Echo = registerPlugin('Echo', {
  watchos: () => new BridgeEcho(),
  wearos: () => new BridgeEcho(),
  dev: () => ({ say: async ({ text }) => ({ text }) }),
})
