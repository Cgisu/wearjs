/**
 * The licenses of the third-party code in the built site, as one text file
 * the site serves. It is made from the modules of the bundles, so it lists
 * what a page loads and nothing else; a package without a license file stops
 * the build.
 */
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { packageOf } from '../../scripts/third-party'

const ICONS = fileURLToPath(new URL('./theme/icons', import.meta.url))
const RULE = `\n${'-'.repeat(78)}\n\n`

const licenseIn = (dir: string): string => {
  const file = fs.readdirSync(dir).find(name => /^licen[cs]e(\.(md|txt))?$/i.test(name))
  if (!file) throw new Error(`${dir} has no license file for the site's notices`)
  // A build tool appends the licenses of its own parts, which are not on the site.
  const [own] = fs.readFileSync(path.join(dir, file), 'utf8').split(/^# Licenses of bundled/m)
  return own.trim()
}

/** The folder of a package that a module id is in, or that a build tool's helper comes from. */
function folderOf(name: string, moduleId: string): string {
  const inside = `node_modules/${name}/`
  const at = moduleId.lastIndexOf(inside)
  if (at !== -1) return moduleId.slice(0, at + inside.length)
  const fromSite = createRequire(import.meta.url)
  const fromTools = createRequire(fromSite.resolve('vitepress/package.json'))
  const entry = fromTools.resolve(name)
  return entry.slice(0, entry.lastIndexOf(inside) + inside.length)
}

export function noticesText(moduleIds: Iterable<string>): string {
  const packages = new Map<string, string>()
  for (const id of moduleIds) {
    const name = packageOf(id)
    if (name && !packages.has(name)) packages.set(name, licenseIn(folderOf(name, id)))
  }
  const byLicense = new Map<string, string[]>([[licenseIn(ICONS), ['lucide-static (icons)']]])
  for (const name of [...packages.keys()].sort()) {
    const license = packages.get(name)!
    byLicense.set(license, [...(byLicense.get(license) ?? []), name])
  }
  const sections = [...byLicense].map(([license, names]) => `${names.join(', ')}\n\n${license}\n`)
  return ['Third-party code, fonts and icons on this site\n', ...sections].join(RULE)
}
