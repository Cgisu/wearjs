// Plugin calls reject with a WearError: `code` tells the reason, and the
// message names the call. The plugins also export the messages they produce
// (SPEECH_MESSAGES, SIGN_IN_MESSAGES) for the reasons one code covers.
import { WearError, type WearErrorCode } from '@wearjs/core'

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The code of a wear.js error, or undefined for any other error. */
export const codeOf = (error: unknown): WearErrorCode | undefined =>
  error instanceof WearError ? error.code : undefined

/**
 * The capability of the plugin is off in wear.config.json, so the shell has
 * no handler for it, or the feature is not set up for the app.
 */
export const isDisabled = (error: unknown): boolean => codeOf(error) === 'DISABLED'
