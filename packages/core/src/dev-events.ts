import { devtoolsEnabled, emitDevtools, onDevtoolsCommand } from './devtools/hook'
import { getPlatform } from './platform'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** Delivers one simulated event to a development fallback. */
export type DevPluginEventReceiver = (event: string, data: unknown) => void

const receivers = new Map<string, DevPluginEventReceiver[]>()
let stopRoute: (() => void) | undefined

/**
 * Route the `emitPluginEvent` command of the developer tools to development
 * fallbacks. On a watch the native bridge delivers that command (see
 * `getBridge`); without a watch (`dev`) there is no bridge, so this route
 * reports the event to tools as the bridge would and hands it to the
 * fallback registered for the plugin, if the app has created one.
 */
function installRoute(): void {
  if (stopRoute !== undefined || !devtoolsEnabled()) {
    return
  }
  stopRoute = onDevtoolsCommand('emitPluginEvent', command => {
    if (getPlatform() !== 'dev') {
      return
    }
    emitDevtools({
      type: 'bridge',
      phase: 'event',
      plugin: command.plugin,
      event: command.event,
      data: command.data,
    })
    for (const receive of (receivers.get(command.plugin) ?? []).slice()) {
      receive(command.event, command.data)
    }
  })
}

/**
 * Let a plugin's development fallback receive the events the developer tools
 * send (`emitPluginEvent`), the way native events reach a plugin on a watch.
 * A plugin calls this from its `dev` factory with the instance it returns.
 * Returns an unsubscribe; a no-op unless developer tools are enabled.
 */
export function onDevPluginEvent(plugin: string, receive: DevPluginEventReceiver): () => void {
  // The development path stays inside the check, so a release bundle keeps an
  // empty function and none of the route.
  if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
    return addReceiver(plugin, receive)
  }
  return () => undefined
}

function addReceiver(plugin: string, receive: DevPluginEventReceiver): () => void {
  installRoute()
  const list = receivers.get(plugin) ?? []
  list.push(receive)
  receivers.set(plugin, list)
  return () => {
    const next = (receivers.get(plugin) ?? []).filter(item => item !== receive)
    if (next.length > 0) {
      receivers.set(plugin, next)
    } else {
      receivers.delete(plugin)
    }
  }
}

/** Forget the route and every receiver (tests, after `resetDevtools`). */
export function resetDevPluginEvents(): void {
  stopRoute?.()
  stopRoute = undefined
  receivers.clear()
}

// A development build routes the command from load, so an event for a plugin
// the app has not created yet still reaches the tools' event list.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  installRoute()
}
