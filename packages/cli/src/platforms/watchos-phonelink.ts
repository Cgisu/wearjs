/**
 * Swift sources of the PhoneLink plugin on watchOS, generated into the shell
 * only when `capabilities.phoneLink` is on: the watch side of the
 * WatchConnectivity link, the iPhone side the container app is built from, and
 * the sample iPhone app. A message and a context are JSON objects carried as
 * UTF-8 JSON bytes, so both sides agree on what survives the trip.
 *
 * The watch side, the iPhone side and the codec are files of the plugin; the
 * CLI (the companionApp host feature) writes the iPhone side with the codec
 * after it, as one file, and the sample iPhone app.
 */

import type { ResolvedPlugin } from '../plugins/resolved'
import { readPluginFile, renderPluginFile } from '../plugins/resolved'
import { readNativeFile } from './native-files'

/**
 * The payload rules and JSON conversions both sides share. It holds no
 * WatchConnectivity, so the same text is compiled into the watch app and
 * into the iPhone app.
 */
export const phoneLinkCodecSwift = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/watchos/WearPhoneLinkCodec.swift')

/** The watch side: the WCSession owner and the handler behind the PhoneLink plugin. */
export const wearPhoneLinkSwift = (plugin: ResolvedPlugin): string =>
  renderPluginFile(plugin, 'native/watchos/WearPhoneLink.swift', {})

/**
 * The iPhone side: the class the container app and the developer's own iPhone
 * code use, followed by the codec it compiles with.
 */
export const companionPhoneLinkSwift = (plugin: ResolvedPlugin): string =>
  `${readPluginFile(plugin, 'native/ios/WearPhoneLink.swift')}\n${phoneLinkCodecSwift(plugin)}`

/** The iPhone side's inbox: the watch's messages that the app has not taken yet. */
export const companionInboxSwift = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/ios/WearPhoneLinkInbox.swift')

/** The sample iPhone app, written once and owned by the app afterwards. */
export const companionAppSwift = readNativeFile('watchos/Companion/CompanionApp.swift')
