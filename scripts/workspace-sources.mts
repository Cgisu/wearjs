/**
 * Where the names of the workspace packages lead when something runs from the
 * sources instead of the built packages: the unit tests and the documentation
 * site. The `.js` specifiers of the node16 sources resolve to their `.ts`
 * files without an entry here.
 */
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const at = (relative: string): string => path.join(ROOT, relative)

export interface Alias {
  find: RegExp
  replacement: string
}

export const sources: Alias[] = [
  { find: /^@wearjs\/core$/, replacement: at('packages/core/src') },
  { find: /^@wearjs\/core\/devtools$/, replacement: at('packages/core/src/devtools') },
  { find: /^@wearjs\/wearx$/, replacement: at('packages/wearx/src') },
  { find: /^@wearjs\/ui$/, replacement: at('packages/ui/src') },
  { find: /^@wearjs\/preview$/, replacement: at('packages/preview/src') },
  { find: /^@wearjs\/ui\/schema$/, replacement: at('packages/ui/src/schema') },
  { find: /^@wearjs\/devtools$/, replacement: at('packages/devtools/src/ui') },
  { find: /^@wearjs\/devtools\/model$/, replacement: at('packages/devtools/src/model') },
  { find: /^@wearjs\/devtools\/host$/, replacement: at('packages/devtools/src/host') },
  { find: /^@wearjs\/testing$/, replacement: at('packages/testing/src') },
  { find: /^@wearjs\/testing\/node$/, replacement: at('packages/testing/src/node') },
]
