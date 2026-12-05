/**
 * Swift source of the Sessions plugin on watchOS, generated into the shell only
 * when `capabilities.sessions` is on. The extended runtime session and its
 * delegate are owned by the app (`WearSessions.shared`), not by the script's
 * runtime: the session outlives a replaced script.
 */

import { readRepoPluginFile } from './native-files'

export const wearSessionsSwift = readRepoPluginFile('sessions', 'watchos/WearSessions.swift')
