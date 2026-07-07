import type { WearPlatform } from './types'

export type WearErrorCode =
  | 'UNAVAILABLE'
  | 'UNIMPLEMENTED'
  | 'BRIDGE_NOT_FOUND'
  | 'INVALID_RESPONSE'
  | 'TIMEOUT'
  | 'ASYNC_IMPL'

/** Base error for everything thrown by wear.js. */
export class WearError extends Error {
  readonly code: WearErrorCode

  constructor(message: string, code: WearErrorCode) {
    super(message)
    this.name = 'WearError'
    this.code = code
  }
}

/** Thrown when a plugin method is called on a platform with no implementation. */
export class UnimplementedError extends WearError {
  constructor(pluginName: string, platform: WearPlatform) {
    super(`"${pluginName}" has no implementation for platform "${platform}"`, 'UNIMPLEMENTED')
    this.name = 'UnimplementedError'
  }
}

/** Thrown when the native bridge for the current platform is missing. */
export class BridgeNotFoundError extends WearError {
  constructor(platform: WearPlatform) {
    super(`No native bridge available on platform "${platform}"`, 'BRIDGE_NOT_FOUND')
    this.name = 'BridgeNotFoundError'
  }
}
