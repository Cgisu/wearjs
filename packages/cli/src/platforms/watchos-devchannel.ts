/**
 * The development channel of the watchOS shell: how an app started by
 * `wear dev --target watchos` reaches the dev server's device sessions.
 *
 * Everything here is compiled in Debug configurations only (`#if DEBUG`); a
 * Release build contains neither the type nor the host operations that call it.
 *
 * Constraints that shape it (measured on a physical watch):
 * - `URLSessionWebSocketTask` fails at once with NSURLErrorDomain -1009 on a
 *   watch, and plain HTTP to the Mac's LAN address times out. A simulator
 *   shares the Mac's loopback, so it can use HTTP to 127.0.0.1.
 * - `devicectl device process launch --console` streams the app's standard
 *   output to the Mac, and `devicectl device copy to` writes files into the
 *   app's data container. A physical watch therefore uses the `console`
 *   transport: events leave as lines on standard output, commands arrive as
 *   files that the Mac copies in.
 * - A watch app is suspended almost at once when the display is off, so no
 *   part of the channel relies on timers firing; every step is retried from
 *   whatever event wakes the app next. A reload sent then takes effect when
 *   the app is active again.
 *
 * Reload: the server (or the Mac, on the console transport) sends an
 * instruction, `{"channel":"reload","bundle":"<id>"}`, in the same array as
 * the protocol commands. The channel recognises it by its `channel` key and
 * does not hand it to JavaScript. The script comes from exactly two places:
 * the bundle route of the dev server (http) or
 * `Documents/wear-dev/bundle/<id>.js` (console), at most 8 MB, under an id
 * made of letters, digits, `-` and `_`.
 */

import { devTransportScript } from './dev-transport-script'
import { renderNativeFile } from './native-files'

/** Environment variables the CLI sets for the app. */
export const DEV_ENV = {
  transport: 'WEAR_DEV_TRANSPORT',
  server: 'WEAR_DEV_SERVER',
  token: 'WEAR_DEV_TOKEN',
  client: 'WEAR_DEV_CLIENT',
} as const

/** Prefix of a line that carries one batch of events on standard output. */
export const CONSOLE_EVENTS_PREFIX = '@@wear-devtools '
/** Prefix of the line that says the channel is up; followed by the client id. */
export const CONSOLE_READY_PREFIX = '@@wear-devtools-ready '
/** Where the console transport looks for command files, relative to Documents/. */
export const COMMANDS_DIR = 'wear-dev/commands'
/** Where the Mac copies device bundles for the console transport, relative to Documents/. */
export const BUNDLE_DIR = 'wear-dev/bundle'
/** Route of the dev server that serves the current device bundle (http transport). */
export const BUNDLE_ROUTE = '/__wear/device/bundle'
/** Response header of that route: the id of the build the body is. */
export const BUNDLE_ID_HEADER = 'X-Wear-Bundle-Id'
/** A development build refuses a script larger than this; a device bundle is a few hundred kB. */
export const MAX_BUNDLE_BYTES = 8 * 1024 * 1024
/** Darwin notification posted after a command file was copied in. */
export const COMMAND_NOTIFICATION = 'dev.wearjs.devtools.command'

/**
 * Evaluated after the bootstrap script, only when a channel exists; shared
 * with the Wear OS shell.
 */
export const devChannelScript = devTransportScript

export const wearDevChannelSwift = renderNativeFile('watchos/Sources/WearDevChannel.swift', {
  tokens: {
    DEV_ENV_TRANSPORT: DEV_ENV.transport,
    DEV_ENV_SERVER: DEV_ENV.server,
    DEV_ENV_TOKEN: DEV_ENV.token,
    DEV_ENV_CLIENT: DEV_ENV.client,
    CONSOLE_EVENTS_PREFIX_WORD: CONSOLE_EVENTS_PREFIX.trim(),
    CONSOLE_EVENTS_PREFIX: CONSOLE_EVENTS_PREFIX,
    CONSOLE_READY_PREFIX: CONSOLE_READY_PREFIX,
    COMMANDS_DIR: COMMANDS_DIR,
    BUNDLE_DIR: BUNDLE_DIR,
    BUNDLE_ROUTE: BUNDLE_ROUTE,
    BUNDLE_ID_HEADER: BUNDLE_ID_HEADER,
    MAX_BUNDLE_BYTES: String(MAX_BUNDLE_BYTES),
    COMMAND_NOTIFICATION: COMMAND_NOTIFICATION,
    DEV_TRANSPORT_SCRIPT: devChannelScript,
  },
})
