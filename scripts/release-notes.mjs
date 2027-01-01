// Writes the text of a release's page on GitHub from CHANGELOG.md.
//
//   node scripts/release-notes.mjs v1.0.0 release/notes.md
//
// The text is the section of the version the tag names, without its heading.
// Links to files of the repository become links to the file at the tag, since
// a release page resolves no relative link, and each paragraph becomes one
// line, since the page shows every line break. GitHub takes at most 125,000
// characters; a longer section is cut after its last whole line, with a link
// to the changelog. A version without a section, or with an empty one, fails.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseReleaseTag } from './release-tag.mjs'

/** The most characters GitHub accepts as the text of a release. */
export const NOTES_LIMIT = 125_000

/**
 * The entries of one version, without the `## [version]` heading.
 *
 * @param {string} changelog the text of CHANGELOG.md
 * @param {string} version the version, e.g. `1.0.0`
 * @returns {string}
 * @throws {Error} when the version has no section or an empty one
 */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n')
  const start = lines.findIndex(line => line.startsWith(`## [${version}]`))
  if (start === -1) throw new Error(`CHANGELOG.md has no section "## [${version}]"`)
  const length = lines.slice(start + 1).findIndex(line => line.startsWith('## '))
  const end = length === -1 ? lines.length : start + 1 + length
  const section = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
  if (section === '') throw new Error(`the section "## [${version}]" of CHANGELOG.md is empty`)
  return section
}

/**
 * Markdown with each paragraph on one line. GitHub shows a line break inside a
 * paragraph of a release page as a break, and CHANGELOG.md is wrapped.
 *
 * @param {string} markdown
 * @returns {string}
 */
export function unwrapped(markdown) {
  const lines = []
  let code = false
  /** Whether the next line can continue the last one. */
  let open = false
  for (const line of markdown.split('\n')) {
    const fence = /^\s*(```|~~~)/.test(line)
    const alone = code || fence || line.trim() === '' || /^\s*(#{1,6} |\||<)/.test(line)
    if (open && !alone && !/^\s*([-*+>]|\d+[.)]) /.test(line)) {
      lines.push(`${lines.pop()} ${line.trim()}`)
    } else {
      lines.push(line)
    }
    open = !alone
    if (fence) code = !code
  }
  return lines.join('\n')
}

/**
 * The text of the release page.
 *
 * @param {string} changelog the text of CHANGELOG.md
 * @param {string} tag the git tag, e.g. `v1.0.0`
 * @param {string} repository the repository's address, without a slash at the end
 * @param {number} [limit] the most characters the text may have
 * @returns {string}
 */
export function releaseNotes(changelog, tag, repository, limit = NOTES_LIMIT) {
  const files = `${repository}/blob/${tag}/`
  const text =
    unwrapped(changelogSection(changelog, parseReleaseTag(tag).version)).replace(
      /\]\((?![a-z][a-z0-9+.-]*:|#)(?:\.\/)?([^)\s]+)\)/gi,
      `](${files}$1)`,
    ) + '\n'
  if (text.length <= limit) return text
  const rest = `\nThe other changes are in the [changelog](${files}CHANGELOG.md).\n`
  const cut = text.slice(0, limit - rest.length)
  return cut.slice(0, cut.lastIndexOf('\n') + 1) + rest
}

function main([tag, file]) {
  if (tag === undefined || file === undefined) {
    console.error('usage: node scripts/release-notes.mjs <tag> <file>')
    return 2
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const read = name => fs.readFileSync(path.join(root, name), 'utf8')
  const repository = JSON.parse(read('package.json'))
    .repository.url.replace(/^git\+/, '')
    .replace(/\.git$/, '')
  try {
    const notes = releaseNotes(read('CHANGELOG.md'), tag, repository)
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
    fs.writeFileSync(file, notes)
    console.log(`release-notes: ${notes.length} characters for ${tag}`)
    return 0
  } catch (error) {
    console.error(`release-notes: ${error.message}`)
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
