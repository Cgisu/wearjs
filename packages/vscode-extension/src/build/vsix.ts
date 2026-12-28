import { inflateRawSync } from 'zlib'

/**
 * What goes into the packaged extension (`.vsix`) and how to read one back.
 * Pure functions: the package script (`package.ts`), its spec and the editor
 * check use them.
 */

/** The `publisher` of `package.json` until an id is chosen (store/listing.md). */
export const PLACEHOLDER_PUBLISHER = 'publisher-id-not-chosen'

/**
 * The largest packaged file accepted. The file holds the bundled extension,
 * the inspector, the schema, the snippets, the icon and the walkthrough
 * images; the limit leaves room for them to grow and catches a dependency
 * tree or a source map that should not be there.
 */
export const VSIX_SIZE_LIMIT = 512 * 1024

export interface MarketplaceVersion {
  /** `major.minor.patch`, the only form the Marketplace takes. */
  version: string
  /** Whether the file is marked as a pre-release (`vsce package --pre-release`). */
  preRelease: boolean
}

/** The patch a pre-release label starts from, in the order of the labels. */
const STAGE_BASE: Record<string, number> = { alpha: 1000, beta: 2000, rc: 3000 }

/**
 * The version written into the packaged manifest. The Marketplace takes
 * `major.minor.patch` only (no semver pre-release tags). A pre-release
 * `M.m.0-<label>.N` has to come before its release, so it is written into the
 * minor before it (99 of the major before for `M.0.0`), with the patch
 * 1000 + N for an alpha, 2000 + N for a beta and 3000 + N for a release
 * candidate, and is marked as a pre-release. A version without a label is used
 * as it is.
 */
export const marketplaceVersion = (workspaceVersion: string): MarketplaceVersion => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/.exec(workspaceVersion)
  if (match) {
    const [major = 0, minor = 0, patch = 0] = match.slice(1, 4).map(Number)
    const base = STAGE_BASE[match[4] ?? '']
    if (base === undefined) return { version: `${major}.${minor}.${patch}`, preRelease: false }
    const n = Number(match[5])
    if (patch === 0 && major + minor > 0 && n < 1000) {
      const before = minor > 0 ? `${major}.${minor - 1}` : `${major - 1}.99`
      return { version: `${before}.${base + n}`, preRelease: true }
    }
  }
  throw new Error(
    `The version ${workspaceVersion} has no Marketplace version: the package script maps M.m.0-alpha.N, M.m.0-beta.N and M.m.0-rc.N, with N below 1000, and takes M.m.p as it is.`,
  )
}

/** The line the package script prints while the publisher is the placeholder. */
export const publisherNote = (publisher: string): string | undefined =>
  publisher === PLACEHOLDER_PUBLISHER
    ? `The file cannot be published until package.json has a publisher id in place of ${PLACEHOLDER_PUBLISHER}.`
    : undefined

/**
 * The packaged files, relative to the package directory. The manifest points
 * at `dist/extension.js`, the icon, the schema, the snippets and the
 * walkthrough images; the extension loads the inspector from `dist/inspector/`.
 */
export const PACKAGED_FILES: readonly string[] = [
  'LICENSE',
  'README.md',
  'dist/THIRD_PARTY_NOTICES.txt',
  'dist/extension.js',
  'dist/icon.png',
  'dist/inspector/devtools.css',
  'dist/inspector/devtools.js',
  'dist/schemas/wear.config.schema.json',
  'dist/snippets/wear.json',
  'media/walkthrough/capability.svg',
  'media/walkthrough/create.svg',
  'media/walkthrough/inspect.svg',
  'media/walkthrough/preview.svg',
  'media/walkthrough/run.svg',
  'package.json',
]

/**
 * The files of the package directory (forward slashes, relative) that go into
 * the packaged extension: the manifest, the README, the LICENSE, the build
 * output in `dist/` without source maps or packaged files, and the
 * walkthrough images in `media/`. Sorted.
 */
export const packagedFiles = (files: readonly string[]): string[] =>
  files
    .filter(
      file =>
        file === 'package.json' ||
        file === 'README.md' ||
        file === 'LICENSE' ||
        (file.startsWith('dist/') && !/\.(map|vsix)$/.test(file)) ||
        file.startsWith('media/'),
    )
    .sort()

/** The packaged files that vsce stores under another name. */
const VSIX_RENAMED: Record<string, string> = {
  LICENSE: 'LICENSE.txt',
  'README.md': 'readme.md',
}

/**
 * The entries of the `.vsix` that vsce writes for the given packaged files:
 * the two files of the Open Packaging Conventions container and each file
 * under `extension/`, the README as `readme.md` and a LICENSE without an
 * extension given `.txt`. Sorted.
 */
export const vsixEntryNames = (files: readonly string[]): string[] =>
  [
    '[Content_Types].xml',
    'extension.vsixmanifest',
    ...files.map(file => `extension/${VSIX_RENAMED[file] ?? file}`),
  ].sort()

export interface ZipEntry {
  name: string
  /** Uncompressed size in bytes. */
  size: number
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

/** The central directory of a zip file (no zip64, which a `.vsix` of this size does not need). */
const centralEntries = (
  zip: Buffer,
): (ZipEntry & { method: number; offset: number; compressed: number })[] => {
  let end = -1
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at -= 1) {
    if (zip.readUInt32LE(at) === EOCD) {
      end = at
      break
    }
  }
  if (end < 0) {
    throw new Error('not a zip file: no end of central directory')
  }
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const entries = []
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(at) !== CENTRAL) {
      throw new Error(`not a zip file: bad central directory entry ${index}`)
    }
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    entries.push({
      name: zip.toString('utf8', at + 46, at + 46 + nameLength),
      size: zip.readUInt32LE(at + 24),
      compressed: zip.readUInt32LE(at + 20),
      method: zip.readUInt16LE(at + 10),
      offset: zip.readUInt32LE(at + 42),
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** The entries of a zip file, in the order of its central directory. */
export const zipEntries = (zip: Buffer): ZipEntry[] =>
  centralEntries(zip).map(({ name, size }) => ({ name, size }))

/** The contents of one entry of a zip file (stored or deflated). */
export const zipEntry = (zip: Buffer, name: string): Buffer => {
  const entry = centralEntries(zip).find(item => item.name === name)
  if (!entry) {
    throw new Error(`the zip file has no entry ${name}`)
  }
  if (zip.readUInt32LE(entry.offset) !== LOCAL) {
    throw new Error(`not a zip file: bad local header of ${name}`)
  }
  const start =
    entry.offset + 30 + zip.readUInt16LE(entry.offset + 26) + zip.readUInt16LE(entry.offset + 28)
  const data = zip.subarray(start, start + entry.compressed)
  if (entry.method === 0) {
    return Buffer.from(data)
  }
  if (entry.method === 8) {
    return inflateRawSync(data)
  }
  throw new Error(`${name} uses zip compression method ${entry.method}`)
}

export interface VsixSummary {
  /** `<publisher>.<name>`, the extension id. */
  id: string
  version: string
  preRelease: boolean
  entries: string[]
}

/**
 * Check a packaged file: its size, its entries against `PACKAGED_FILES`, and
 * its manifest. Returns what it read; throws on the first difference.
 */
export const checkVsix = (zip: Buffer): VsixSummary => {
  if (zip.length > VSIX_SIZE_LIMIT) {
    throw new Error(
      `the packaged file has ${zip.length} bytes, over the limit of ${VSIX_SIZE_LIMIT}`,
    )
  }
  const entries = zipEntries(zip)
    .map(entry => entry.name)
    .sort()
  const expected = vsixEntryNames(PACKAGED_FILES)
  const extra = entries.filter(name => !expected.includes(name))
  const missing = expected.filter(name => !entries.includes(name))
  if (extra.length > 0 || missing.length > 0) {
    throw new Error(
      `the packaged file differs from the expected list: extra ${extra.join(', ') || 'none'}; missing ${missing.join(', ') || 'none'}`,
    )
  }
  const manifest = JSON.parse(zipEntry(zip, 'extension/package.json').toString('utf8')) as {
    name: string
    publisher: string
    version: string
  }
  const vsixManifest = zipEntry(zip, 'extension.vsixmanifest').toString('utf8')
  return {
    id: `${manifest.publisher}.${manifest.name}`,
    version: manifest.version,
    preRelease: /Id="Microsoft\.VisualStudio\.Code\.PreRelease" Value="true"/.test(vsixManifest),
    entries,
  }
}
