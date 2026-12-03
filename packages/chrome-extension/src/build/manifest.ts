import { ICON_SIZES } from './icons'

export interface Manifest {
  manifest_version: 3
  name: string
  version: string
  version_name: string
  description: string
  minimum_chrome_version: string
  devtools_page: string
  icons: Record<string, string>
}

/** At most 132 characters: the Chrome Web Store shows it as the item's summary. */
export const MANIFEST_DESCRIPTION =
  'Inspect wear.js smartwatch apps in DevTools: screen tree, state, navigation, plugin calls, logs and performance.'

const STAGE_BASE: Record<string, number> = { alpha: 1000, beta: 2000, rc: 3000 }
const RELEASE_BASE = 4000
const MAX_PART = 65535

/**
 * Map a package version to the manifest `version` and `version_name`.
 *
 * `version` takes one to four integers of 0..65535 and is compared numerically
 * (developer.chrome.com/docs/extensions/reference/manifest/version), so a
 * prerelease suffix cannot be written as text. It becomes a fourth integer
 * that grows through alpha, beta, rc and the release, which keeps every
 * upload newer than the one before it: `0.1.0-alpha.1` is `0.1.0.1001` and
 * `0.1.0` is `0.1.0.4000`. The full string stays in `version_name`.
 */
export const mapVersion = (packageVersion: string): { version: string; versionName: string } => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)(?:\.(\d+))?)?$/.exec(packageVersion)
  if (!match) {
    throw new Error(
      `Cannot map package version "${packageVersion}" to an extension version; ` +
        'expected X.Y.Z or X.Y.Z-(alpha|beta|rc).N',
    )
  }
  const [, major, minor, patch, stage, number] = match
  const counter = Number(number ?? 0)
  if (counter >= 1000) {
    throw new Error(`Prerelease number ${counter} in "${packageVersion}" must be below 1000`)
  }
  const fourth = (stage === undefined ? RELEASE_BASE : (STAGE_BASE[stage] as number)) + counter
  const parts = [Number(major), Number(minor), Number(patch), fourth]
  if (parts.some(part => part > MAX_PART)) {
    throw new Error(`Package version "${packageVersion}" has a part above ${MAX_PART}`)
  }
  return { version: parts.join('.'), versionName: packageVersion }
}

/** The whole manifest: no permissions, content scripts or background worker. */
export const createManifest = (packageVersion: string): Manifest => {
  const { version, versionName } = mapVersion(packageVersion)
  const icons: Record<string, string> = {}
  for (const size of ICON_SIZES) {
    icons[String(size)] = `icons/icon-${size}.png`
  }
  return {
    manifest_version: 3,
    name: 'wear.js Inspector',
    version,
    version_name: versionName,
    // The store summary; store/listing.md holds the same sentence.
    description: MANIFEST_DESCRIPTION,
    // Manifest V3 needs Chrome 88; the DevTools APIs used here predate it.
    minimum_chrome_version: '110',
    devtools_page: 'devtools.html',
    icons,
  }
}
