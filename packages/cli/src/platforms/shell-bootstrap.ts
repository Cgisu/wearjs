/**
 * bootstrap.js — evaluated in the shell's JS engine (QuickJS on watchOS,
 * Rhino on Wear OS) before app code. Provides the small web-standard
 * surface @wearjs packages expect, all multiplexed through the single
 * native funnel `__wearHost(op, payload)`. One file
 * (`native/shared/bootstrap.js`) for every shell — only the platform name, the
 * bridge version and the bridge global differ.
 */
import { BRIDGE_VERSION } from './error-codes'
import { renderNativeFile } from './native-files'

export const makeBootstrapJs = (platform: 'watchos' | 'wearos'): string =>
  renderNativeFile('shared/bootstrap.js', {
    tokens: {
      PLATFORM: String(platform),
      BRIDGE_VERSION: String(BRIDGE_VERSION),
      BRIDGE_GLOBAL: platform === 'watchos' ? 'WearWatchosBridge' : 'WearAndroidBridge',
    },
  })
