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
  // A release bundle defines __WEAR_DEV__ false and leaves the fallback out.
  // This package is CommonJS, which is bundled whole, so the fallback is
  // written inside the condition instead of as a class of its own.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => ({ say: async ({ text }) => ({ text }) })
      : undefined,
})
