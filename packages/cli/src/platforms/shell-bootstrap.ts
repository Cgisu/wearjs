/**
 * bootstrap.js — evaluated in the shell's JS engine (QuickJS on watchOS,
 * Rhino on Wear OS) before app code. Provides the small web-standard
 * surface @wearjs packages expect, all multiplexed through the single
 * native funnel `__wearHost(op, ...payloads)`, and the entry points the
 * shell calls by reference (`__wearTimerFire`, `__wearFetchDone`,
 * `__wearRestore`). One file (`native/shared/bootstrap.js`) for every shell
 * — only the platform name, the bridge version and the bridge global differ.
 */
import { WEAR_VERSIONS } from '@wearjs/core'
import { renderNativeFile } from './native-files'

/** The bridge protocol version written into bootstrap.js: `WEAR_VERSIONS.bridge` of `@wearjs/core`. */
export const BOOTSTRAP_BRIDGE_VERSION: number = WEAR_VERSIONS.bridge

export const makeBootstrapJs = (platform: 'watchos' | 'wearos'): string =>
  renderNativeFile('shared/bootstrap.js', {
    tokens: {
      PLATFORM: String(platform),
      BRIDGE_VERSION: String(BOOTSTRAP_BRIDGE_VERSION),
      BRIDGE_GLOBAL: platform === 'watchos' ? 'WearWatchosBridge' : 'WearAndroidBridge',
    },
  })
