import { cliPlugins } from '../src/plugins/builtin'
import type { ResolvedPlugin } from '../src/plugins/resolved'

/**
 * Every built-in plugin, as the platform context of a project that has all
 * of them holds them. Specs that call a generator directly pass these.
 */
export const workspacePlugins = (): readonly ResolvedPlugin[] => cliPlugins()
