/**
 * Swift source of the Sessions plugin on watchOS, generated into the shell only
 * when `capabilities.sessions` is on. The extended runtime session and its
 * delegate are owned by the app (`WearSessions.shared`), not by the script's
 * runtime: the session outlives a replaced script.
 */

import { readNativeFile } from './native-files'

export const wearSessionsSwift = readNativeFile('plugins/sessions/watchos/WearSessions.swift')
