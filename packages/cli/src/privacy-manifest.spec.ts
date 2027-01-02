import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { platformContext } from './commands/add'
import { initProject } from './commands/init'
import { getPlatformDefinition } from './platforms'
import { BUILTIN_CAPABILITIES } from './plugins/builtin'
import { installWorkspacePlugins } from '../test/workspace-plugins'

/**
 * The privacy manifests of a generated watchOS project against the code the
 * project compiles. Apple names the APIs that need a reason in the manifest
 * (developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype);
 * each category that the Swift sources of a target use outside `#if DEBUG`
 * must be declared in that target's manifest, and a declared category must
 * have a use. The reasons are checked by store-ready.spec.ts: a scan cannot
 * tell why code reads a value.
 */

/** Apple's list of required-reason APIs, by category, as the patterns that find a use in Swift. */
const REQUIRED_REASON_APIS: Record<string, RegExp[]> = {
  NSPrivacyAccessedAPICategoryFileTimestamp: [
    /\b(creationDate|modificationDate|fileModificationDate|contentModificationDateKey|creationDateKey)\b/,
    /\b(getattrlist|getattrlistbulk|fgetattrlist|getattrlistat|stat|fstat|fstatat|lstat)\s*\(/,
  ],
  NSPrivacyAccessedAPICategorySystemBootTime: [/\bsystemUptime\b/, /\bmach_absolute_time\s*\(/],
  NSPrivacyAccessedAPICategoryDiskSpace: [
    /\b(volumeAvailableCapacityKey|volumeAvailableCapacityForImportantUsageKey|volumeAvailableCapacityForOpportunisticUsageKey|volumeTotalCapacityKey|systemFreeSize|systemSize)\b/,
    /\b(statfs|statvfs|fstatfs|fstatvfs|getattrlist|fgetattrlist|getattrlistat)\s*\(/,
  ],
  NSPrivacyAccessedAPICategoryActiveKeyboards: [/\bactiveInputModes\b/],
  // SwiftUI's @AppStorage keeps its value in user defaults.
  NSPrivacyAccessedAPICategoryUserDefaults: [/\b(NS)?UserDefaults\b/, /@AppStorage\b/],
}

/**
 * The text of a Swift file that a release build compiles: the lines outside
 * `#if DEBUG` branches (the `#else` branch of one is release code), without
 * whole-line comments.
 */
const releaseCode = (text: string): string => {
  const kept: string[] = []
  // For each open #if, whether its current branch is debug code.
  const open: boolean[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (/^#if\b/.test(trimmed)) open.push(trimmed === '#if DEBUG')
    else if (/^#(else|elseif)\b/.test(trimmed)) open[open.length - 1] = false
    else if (trimmed === '#endif') open.pop()
    else if (!open.includes(true) && !trimmed.startsWith('//')) kept.push(line)
  }
  return kept.join('\n')
}

interface Use {
  file: string
  category: string
}

/** The required-reason categories each file uses, from its text as given. */
const usesIn = (files: { path: string; text: string }[]): Use[] =>
  files.flatMap(file =>
    Object.entries(REQUIRED_REASON_APIS)
      .filter(([, patterns]) => patterns.some(pattern => pattern.test(file.text)))
      .map(([category]) => ({ file: file.path, category })),
  )

const declaredIn = (manifest: string): string[] =>
  [
    ...manifest.matchAll(
      /<key>NSPrivacyAccessedAPIType<\/key>\s*<string>(NSPrivacyAccessedAPICategory\w+)<\/string>/g,
    ),
  ].map(match => match[1])

const FIXTURE = path.resolve(__dirname, '../../../.github/fixtures/all-capabilities')

let dir: string
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-privacy-'))
  initProject({ projectDir: dir, appName: 'CI Watch', appId: 'com.example.ciwatch' })
  installWorkspacePlugins(dir)
  // The widgets capability reads the app's declarations.
  fs.copyFileSync(path.join(FIXTURE, 'app/widgets.ts'), path.join(dir, 'app/widgets.ts'))
})
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** The generated watchOS project with these capabilities on and every other one off. */
const generateWith = (on: string[]): { path: string; text: string }[] => {
  const config = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'wear.config.json'), 'utf8'))
  config.capabilities = Object.fromEntries(
    BUILTIN_CAPABILITIES.map(capability => [capability.key, on.includes(capability.key)]),
  )
  fs.writeFileSync(path.join(dir, 'wear.config.json'), JSON.stringify(config))
  const definition = getPlatformDefinition('watchos')
  return definition
    .generate(platformContext(dir, definition))
    .map(file => ({ path: file.path, text: file.content.toString() }))
}

/** The Swift sources of a target (by folder), as a release build compiles them. */
const swiftOf = (
  files: { path: string; text: string }[],
  folders: string[],
): { path: string; text: string }[] =>
  files
    .filter(
      file =>
        file.path.endsWith('.swift') && folders.some(folder => file.path.startsWith(`${folder}/`)),
    )
    .map(file => ({ path: file.path, text: releaseCode(file.text) }))

/** Each capability alone, with the ones it turns on; none; every one. */
const SETS: [string, string[]][] = [
  ['no capability', []],
  ...BUILTIN_CAPABILITIES.map(
    capability => [capability.key, [capability.key, ...capability.enables]] as [string, string[]],
  ),
  ['every capability', BUILTIN_CAPABILITIES.map(capability => capability.key)],
]

describe('the privacy manifests of a generated watchOS project', () => {
  it('has a pattern for each of the five categories of required-reason APIs', () => {
    expect(Object.keys(REQUIRED_REASON_APIS).sort()).toEqual([
      'NSPrivacyAccessedAPICategoryActiveKeyboards',
      'NSPrivacyAccessedAPICategoryDiskSpace',
      'NSPrivacyAccessedAPICategoryFileTimestamp',
      'NSPrivacyAccessedAPICategorySystemBootTime',
      'NSPrivacyAccessedAPICategoryUserDefaults',
    ])
  })

  it('finds the file timestamps that only the development channel reads, once #if DEBUG is kept', () => {
    // The control of the scan: the channel compares the modification dates
    // of the bundles it was handed, in debug builds only.
    const channel = generateWith([]).find(file => file.path === 'Sources/WearDevChannel.swift')
    expect(channel).toBeDefined()
    const whole = usesIn([{ path: channel!.path, text: channel!.text }])
    expect(whole.map(use => use.category)).toContain('NSPrivacyAccessedAPICategoryFileTimestamp')
    expect(usesIn([{ path: channel!.path, text: releaseCode(channel!.text) }])).toEqual([])
  })

  it.each(SETS)('declares what the watch app uses with %s', (_name, on) => {
    const files = generateWith(on)
    const manifest = files.find(file => file.path === 'Resources/PrivacyInfo.xcprivacy')
    expect(manifest).toBeDefined()
    const used = usesIn(swiftOf(files, ['Sources', 'Native']))
    const declared = declaredIn(manifest!.text)
    // Every use is declared, and every declaration has a use.
    expect(
      used.filter(use => !declared.includes(use.category)).map(u => `${u.file}: ${u.category}`),
    ).toEqual([])
    expect(declared.filter(category => !used.some(use => use.category === category))).toEqual([])
  })

  it('declares what the companion iPhone app uses in its own manifest', () => {
    const files = generateWith(['phoneLink'])
    const manifest = files.find(file => file.path === 'Companion/PrivacyInfo.xcprivacy')
    expect(manifest).toBeDefined()
    const used = usesIn(swiftOf(files, ['Companion']))
    expect(used.length).toBeGreaterThan(0)
    expect([...new Set(used.map(use => use.category))].sort()).toEqual(
      [...new Set(declaredIn(manifest!.text))].sort(),
    )
  })
})
