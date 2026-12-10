import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  reportError,
  type PluginListenerHandle,
} from '@wearjs/core'
import { BUTTONS_FAILURES } from './failures'

/** The multifunction buttons a watch may have, besides the system's own. */
export type HardwareButtonId = 'stem1' | 'stem2' | 'stem3'

/**
 * Every {@link HardwareButtonId}, in order. The plugin does not check a button
 * against it: a press carries the id the shell or the developer tools send.
 */
export const HARDWARE_BUTTONS: readonly HardwareButtonId[] = ['stem1', 'stem2', 'stem3']

export interface HardwareButton {
  id: HardwareButtonId
  /** Where the button sits, as the system describes it (for example "Top right"), when known. */
  label?: string
}

export interface ButtonPress {
  button: HardwareButtonId
}

/** Events, with what each delivers: `press` — a {@link ButtonPress}. */
export interface ButtonsEvents {
  press: ButtonPress
}

/** The name of a {@link ButtonsEvents} event. */
export type ButtonsEvent = keyof ButtonsEvents

/**
 * Presses of a watch's multifunction buttons. Wear OS lets apps use the
 * buttons besides power and launcher; watchOS gives apps no hardware
 * buttons, so `getButtons()` resolves an empty list there.
 *
 * Presses reach the script while it has at least one `press` listener and
 * the app is in front. Without a listener, the first button runs the
 * screen's primary action (a button with `primaryAction: true`) and the
 * others go to the system.
 */
export interface ButtonsPlugin {
  getButtons(): Promise<{ buttons: HardwareButton[] }>
  /** Subscribe to presses; await the handle and call `remove()` to stop. */
  addListener<E extends ButtonsEvent>(
    event: E,
    listener: (data: ButtonsEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

const checkEvent = (event: unknown): ButtonsEvent => {
  if (event !== 'press') invalidArgument('Buttons.addListener needs press')
  return event as ButtonsEvent
}

/** Watch implementation: bridge calls and events handled by the shell. */
class BridgeButtons implements ButtonsPlugin {
  private native = createBridgePlugin('Buttons')
  private listeners = 0
  // The capture request of the current listeners, shared by those added
  // while it is in flight.
  private capture?: Promise<unknown>

  getButtons(): Promise<{ buttons: HardwareButton[] }> {
    return this.native.call('getButtons')
  }

  async addListener<E extends ButtonsEvent>(
    event: E,
    listener: (data: ButtonsEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    checkEvent(event)
    const handle = this.native.on('press', listener as (data: unknown) => void)
    this.listeners += 1
    if (!this.capture) this.capture = this.native.call('setCapture', { capture: true })
    const capture = this.capture
    try {
      await capture
    } catch (error) {
      // Without the capture the listener would never hear a press: take it
      // back, so that a later addListener asks for the capture again.
      handle.remove()
      this.listeners -= 1
      if (this.capture === capture) this.capture = undefined
      reportError(error, 'Buttons capture')
      throw error
    }
    let removed = false
    return {
      remove: () => {
        if (removed) return
        removed = true
        handle.remove()
        this.listeners -= 1
        // The shell gives the buttons back to the primary action and the system.
        if (this.listeners === 0) {
          this.capture = undefined
          this.native
            .call('setCapture', { capture: false })
            .catch((error: unknown) => reportError(error, 'Buttons release'))
        }
      },
    }
  }
}

/**
 * Dev fallback: no buttons unless set in {@link DevButtons.buttons};
 * {@link DevButtons.press} delivers a press to the listeners.
 */
export class DevButtons implements ButtonsPlugin {
  buttons: HardwareButton[] = []
  private events = new EventEmitter()

  async getButtons(): Promise<{ buttons: HardwareButton[] }> {
    return { buttons: this.buttons.map(button => ({ ...button })) }
  }

  async addListener<E extends ButtonsEvent>(
    event: E,
    listener: (data: ButtonsEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(checkEvent(event), listener as (data: unknown) => void)
  }

  /** Simulate a press in dev/tests. */
  press(button: HardwareButtonId): void {
    this.events.emit('press', { button })
  }
}

export { BridgeButtons }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Buttons` plugin: {@link BridgeButtons} on watchOS and Wear OS, {@link DevButtons} in development. */
export const Buttons = registerPlugin<ButtonsPlugin>('Buttons', {
  watchos: () => new BridgeButtons(),
  wearos: () => new BridgeButtons(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const buttons = new DevButtons()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('Buttons', (event, data) => {
            if (event === 'press')
              buttons.press((data as Partial<ButtonPress> | undefined)?.button as HardwareButtonId)
          })
          return buttons
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: BUTTONS_FAILURES,
    capability: 'buttons',
  })
}

export { BUTTONS_FAILURES }
