/**
 * Swift sources of the PhoneLink plugin on watchOS, generated into the shell
 * only when `capabilities.phoneLink` is on: the watch side of the
 * WatchConnectivity link, the iPhone side the container app is built from, and
 * the sample iPhone app. A message and a context are JSON objects carried as
 * UTF-8 JSON bytes, so both sides agree on what survives the trip.
 */

import { readNativeFile, renderNativeFile } from './native-files'

/**
 * The payload rules and JSON conversions both sides share. It holds no
 * WatchConnectivity, so the same text is compiled into the watch app and
 * into the iPhone app.
 */
export const phoneLinkCodecSwift = readNativeFile(
  'plugins/phone-link/watchos/WearPhoneLinkCodec.swift',
)

/** The watch side: the WCSession owner and the handler behind the PhoneLink plugin. */
export const wearPhoneLinkSwift = renderNativeFile(
  'plugins/phone-link/watchos/WearPhoneLink.swift',
  { tokens: { PHONE_LINK_CODEC: phoneLinkCodecSwift } },
)

/** The iPhone side: the class the container app and the developer's own iPhone code use. */
export const companionPhoneLinkSwift = renderNativeFile('watchos/Companion/WearPhoneLink.swift', {
  tokens: { PHONE_LINK_CODEC: phoneLinkCodecSwift },
})

/** The sample iPhone app, written once and owned by the app afterwards. */
export const companionAppSwift = readNativeFile('watchos/Companion/CompanionApp.swift')
