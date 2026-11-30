import type { CommandSpec } from './types'

/**
 * An App Store Connect API key lets a machine with no signed-in Xcode account
 * sign and export; the three values name the key file, its id and the issuer
 * (`xcodebuild -help`: -authenticationKeyPath, -authenticationKeyID,
 * -authenticationKeyIssuerID).
 */
export const API_KEY_VARIABLES = [
  'WEAR_ASC_KEY_PATH',
  'WEAR_ASC_KEY_ID',
  'WEAR_ASC_ISSUER_ID',
] as const

const API_KEY_FLAGS = [
  '-authenticationKeyPath',
  '-authenticationKeyID',
  '-authenticationKeyIssuerID',
] as const

/**
 * The xcodebuild flags for the key named by the environment: none when no
 * variable is set, all three when all are, and an error naming the missing
 * ones otherwise. Values are never part of an error message.
 */
export const authenticationKeyArgs = (
  env: Readonly<Record<string, string | undefined>>,
): string[] => {
  const present = API_KEY_VARIABLES.filter(name => (env[name] ?? '') !== '')
  if (present.length === 0) {
    return []
  }
  const missing = API_KEY_VARIABLES.filter(name => !present.includes(name))
  if (missing.length > 0) {
    throw new Error(
      `An App Store Connect API key needs all of ${API_KEY_VARIABLES.join(', ')}; ` +
        `missing: ${missing.join(', ')}. Set the missing variables, or unset the others ` +
        'to sign with the account signed in to Xcode.',
    )
  }
  return API_KEY_VARIABLES.flatMap((name, index) => [API_KEY_FLAGS[index], env[name] as string])
}

/** Escape text for an XML plist string. */
const plistString = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Export options for `xcodebuild -exportArchive`: `app-store-connect` with
 * `destination` `export` writes a package to upload, and does not upload
 * (`xcodebuild -help`, export option keys).
 */
export const exportOptionsPlist = (
  teamId: string,
): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>export</string>
  <key>signingStyle</key>
  <string>automatic</string>
  <key>teamID</key>
  <string>${plistString(teamId)}</string>
</dict>
</plist>
`

export interface ReleasePlan {
  /** Project name; the archive is `<releaseDir>/<name>.xcarchive`. */
  name: string
  /** Scheme of the iOS container target. */
  scheme: string
  teamId: string
  releaseDir: string
  jobsArgs: string[]
  env: Readonly<Record<string, string | undefined>>
}

/**
 * Archive the container scheme for iOS (a watch app alone has no
 * distribution method), then export it for App Store Connect.
 */
export const releaseCommands = (plan: ReleasePlan): CommandSpec[] => {
  const keyArgs = authenticationKeyArgs(plan.env)
  const archive = `${plan.releaseDir}/${plan.name}.xcarchive`
  const options = `${plan.releaseDir}/ExportOptions.plist`
  return [
    { command: 'xcodegen', args: ['generate'] },
    {
      command: 'xcodebuild',
      args: [
        'archive',
        '-project',
        `${plan.name}.xcodeproj`,
        '-scheme',
        plan.scheme,
        '-configuration',
        'Release',
        '-destination',
        'generic/platform=iOS',
        '-archivePath',
        archive,
        ...plan.jobsArgs,
        '-allowProvisioningUpdates',
        ...keyArgs,
        `DEVELOPMENT_TEAM=${plan.teamId}`,
        'CODE_SIGN_STYLE=Automatic',
      ],
    },
    {
      command: 'xcodebuild',
      args: [
        '-exportArchive',
        '-archivePath',
        archive,
        '-exportPath',
        `${plan.releaseDir}/export`,
        '-exportOptionsPlist',
        options,
        '-allowProvisioningUpdates',
        ...keyArgs,
      ],
      write: { path: options, content: exportOptionsPlist(plan.teamId) },
    },
  ]
}
