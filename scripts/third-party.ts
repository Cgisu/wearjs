import * as fs from 'node:fs'

/**
 * Which packages a bundle contains, and whether each has its notice. The
 * builds of the inspector and of the two extensions call `checkNotices`, so a
 * bundle with a package that packages/devtools/THIRD_PARTY_NOTICES.txt does
 * not list is not written.
 */

/** The file of `@wearjs/devtools` that holds the notices; the extensions copy it. */
export const NOTICES_FILE = 'THIRD_PARTY_NOTICES.txt'

/**
 * Modules that a build plugin makes itself, by the name before the colon in
 * the module id, with the package the code comes from.
 */
const VIRTUAL: Record<string, string> = { 'plugin-vue': '@vitejs/plugin-vue' }

/** The third-party package a module of a bundle belongs to; undefined for the repository's own. */
export const packageOf = (moduleId: string): string | undefined => {
  if (moduleId.startsWith('\0')) {
    const name = moduleId.slice(1).split(/[:/]/)[0] ?? ''
    return VIRTUAL[name] ?? name
  }
  const inside = moduleId.replace(/\\/g, '/').split('node_modules/').slice(1).pop()
  if (inside === undefined) return undefined
  const [first = '', second = ''] = inside.split('/')
  const name = first.startsWith('@') ? `${first}/${second}` : first
  return name.startsWith('@wearjs/') ? undefined : name
}

/** The third-party packages among the modules of a bundle, sorted. */
export const bundledPackages = (moduleIds: Iterable<string>): string[] =>
  [...new Set([...moduleIds].flatMap(id => packageOf(id) ?? []))].sort()

/** The packages that a notices file names on its `Packages:` lines, sorted. */
export const noticedPackages = (notices: string): string[] =>
  [...notices.matchAll(/^Packages: (.+)$/gm)].flatMap(match => (match[1] ?? '').split(', ')).sort()

/** Throw when a bundle contains a package that the notices file does not list. */
export const checkNotices = (
  bundle: string,
  moduleIds: Iterable<string>,
  noticesPath: string,
): void => {
  const noticed = noticedPackages(fs.readFileSync(noticesPath, 'utf8'))
  const missing = bundledPackages(moduleIds).filter(name => !noticed.includes(name))
  if (missing.length > 0) {
    throw new Error(
      `${bundle} contains ${missing.join(', ')} without a notice. Add the license text to ${noticesPath}`,
    )
  }
}
