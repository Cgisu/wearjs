// Plugin calls reject with an Error whose message names the call and the
// reason. The plugins export the messages they produce (SPEECH_MESSAGES,
// SIGN_IN_MESSAGES); the shells add one for a capability that is off.

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * The capability of the plugin is off in wear.config.json, so the shell has
 * no handler for it: `Health is disabled: set "capabilities": { "health": true } …`.
 */
export const isDisabled = (error: unknown): boolean => / is disabled: set /.test(messageOf(error))
