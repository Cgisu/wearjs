import { createHash } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { WearConfig } from './config'
import { getPlatformDefinition, PLATFORM_NAMES, type GeneratedFile } from './platforms'
import { encodePng } from './platforms/icon'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * Golden maps of the shell generators: for each configuration of the matrix
 * and each platform, the SHA-256 of every generated file. A change to the
 * generated output fails here until the maps are rewritten on purpose with
 * UPDATE_GOLDEN=1 and the difference is reviewed.
 *
 * Group rule, by file name: `sources` holds Swift, Kotlin, C, header and
 * JavaScript files (vendored QuickJS included); `project` holds everything
 * else (project specs, manifests, Gradle scripts, property lists, resources,
 * images, ignore files). `flags` lists the files that are not plain managed
 * files (scaffold, toolRewrites).
 */

const GOLDEN_DIR = path.join(__dirname, '__golden__')
const FIXTURE_DIR = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '.github',
  'fixtures',
  'all-capabilities',
)
const UPDATE = process.env.UPDATE_GOLDEN === '1'

const CAPABILITY_KEYS = [
  'haptics',
  'storage',
  'health',
  'secureStorage',
  'phoneLink',
  'notifications',
  'push',
  'sessions',
  'motion',
  'location',
  'buttons',
  'speech',
  'signIn',
  'attestation',
] as const

const allOff = Object.fromEntries(CAPABILITY_KEYS.map(key => [key, false])) as Record<
  (typeof CAPABILITY_KEYS)[number],
  boolean
>

const fixtureConfig = (): WearConfig =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'wear.config.json'), 'utf8')) as WearConfig

/**
 * The texts every capability needs, present in every configuration so that a
 * capability can be turned on alone. Each is read only with its capability on.
 */
const base = (): WearConfig => {
  const fixture = fixtureConfig()
  return {
    appId: fixture.appId,
    appName: fixture.appName,
    appDir: 'app',
    watchos: {
      healthShareUsageDescription: fixture.watchos?.healthShareUsageDescription,
      healthUpdateUsageDescription: fixture.watchos?.healthUpdateUsageDescription,
      motionUsageDescription: fixture.watchos?.motionUsageDescription,
      locationUsageDescription: fixture.watchos?.locationUsageDescription,
      sessionType: fixture.watchos?.sessionType,
    },
    wearos: {
      googleServicesFile: 'google-services.json',
      sessionDescription: fixture.wearos?.sessionDescription,
    },
  }
}

interface Setup {
  /** Files written into the project directory before generating. */
  projectFiles?: Record<string, string | Buffer>
  /** Files written into each platform directory before generating. */
  platformFiles?: Record<string, string>
}

interface Configuration extends Setup {
  name: string
  config: WearConfig
}

const only = (key: (typeof CAPABILITY_KEYS)[number]): Configuration => ({
  name: `only-${key}`,
  config: { ...base(), capabilities: { ...allOff, [key]: true } },
})

const opaqueIcon = (): Buffer => encodePng(1024, 1024, Buffer.alloc(1024 * 1024 * 3, 0x40))

/** A 2x2 PNG for the bundled-assets case. */
const smallImage = (): Buffer => encodePng(2, 2, Buffer.alloc(2 * 2 * 3, 0x80))

const CONFIGURATIONS: Configuration[] = [
  { name: 'default', config: base() },
  { name: 'all-capabilities', config: fixtureConfig() },
  // Each capability alone (push turns notifications on by itself). The
  // single-key cases also reach the cross cases: motion and sessions without
  // health, sessions without notifications, push without phone link, sign-in
  // without Sign in with Apple.
  ...CAPABILITY_KEYS.map(only),
  // The two capabilities that default to on, both turned off (only-haptics
  // and only-storage turn off one each).
  {
    name: 'haptics-and-storage-off',
    config: { ...base(), capabilities: { haptics: false, storage: false } },
  },
  {
    name: 'sign-in-with-apple',
    config: {
      ...base(),
      capabilities: { ...allOff, signIn: true },
      watchos: { ...base().watchos, signInWithApple: true },
    },
  },
  {
    // The entitlement needs the capability as well as the setting.
    name: 'sign-in-with-apple-without-sign-in',
    config: {
      ...base(),
      capabilities: { ...allOff },
      watchos: { ...base().watchos, signInWithApple: true },
    },
  },
  {
    // Both declare the notification permission, sessions also the foreground
    // service one that health declares; each is written once.
    name: 'notifications-and-sessions',
    config: { ...base(), capabilities: { ...allOff, notifications: true, sessions: true } },
  },
  {
    name: 'push-with-phone-link',
    config: { ...base(), capabilities: { ...allOff, push: true, phoneLink: true } },
  },
  {
    name: 'health-target-sdk-36',
    config: {
      ...base(),
      capabilities: { health: true },
      wearos: { ...base().wearos, targetSdkVersion: 36 },
    },
  },
  {
    name: 'configured-icon',
    config: { ...base(), icon: 'icon.png' },
    projectFiles: { 'icon.png': opaqueIcon() },
  },
  {
    name: 'configured-icon-phone-link',
    config: { ...base(), icon: 'icon.png', capabilities: { phoneLink: true } },
    projectFiles: { 'icon.png': opaqueIcon() },
  },
  {
    name: 'app-includes',
    config: base(),
    platformFiles: { 'app.yml': 'targets: {}\n', 'app.gradle': '', 'app-manifest.xml': '' },
  },
  { name: 'network-allow-empty', config: { ...base(), network: { allow: [] } } },
  {
    name: 'network-allow',
    config: {
      ...base(),
      capabilities: { ...allOff },
      network: {
        allow: ['api.example.com', '*.example.org', ' Mixed.Example.NET ', 'api.example.com'],
      },
    },
  },
  {
    name: 'project-values',
    config: {
      ...base(),
      appName: 'Tom & "Jerry\'s" <Watch>',
      version: '2.3.4',
      build: 42,
      watchos: {
        ...base().watchos,
        bundleId: 'com.example.other',
        teamId: 'ABCDE12345',
        deploymentTarget: '10.0',
        usesNonExemptEncryption: true,
      },
      wearos: {
        ...base().wearos,
        applicationId: 'com.example.other_wear',
        minSdkVersion: 33,
        targetSdkVersion: 36,
      },
    },
  },
  {
    name: 'bundled-assets',
    config: base(),
    projectFiles: { 'app/assets/photo.png': smallImage(), 'app/assets/sub/b.png': smallImage() },
  },
]

const isSource = (file: string): boolean => /\.(swift|kt|kts|c|h|js|mjs)$/.test(file)

const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex')

interface GoldenMap {
  project: Record<string, string>
  sources: Record<string, string>
  flags: Record<string, string>
}

const sorted = (record: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

const writeAll = (dir: string, files: Record<string, string | Buffer> | undefined): void => {
  for (const [file, content] of Object.entries(files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), content)
  }
}

const generate = (configuration: Configuration, platform: string): GeneratedFile[] => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-golden-'))
  try {
    fs.copyFileSync(
      path.join(FIXTURE_DIR, 'google-services.json'),
      path.join(projectDir, 'google-services.json'),
    )
    writeAll(projectDir, configuration.projectFiles)
    const platformDir = path.join(projectDir, 'platforms', platform)
    fs.mkdirSync(platformDir, { recursive: true })
    writeAll(platformDir, configuration.platformFiles)
    return getPlatformDefinition(platform).generate({
      plugins: workspacePlugins(),
      projectDir,
      config: configuration.config,
      platformDir,
    })
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true })
  }
}

const goldenMap = (files: GeneratedFile[]): GoldenMap => {
  const map: GoldenMap = { project: {}, sources: {}, flags: {} }
  const seen = new Set<string>()
  for (const file of files) {
    if (seen.has(file.path)) throw new Error(`generated twice: ${file.path}`)
    seen.add(file.path)
    map[isSource(file.path) ? 'sources' : 'project'][file.path] = sha256(file.content)
    const flags = [file.scaffold && 'scaffold', file.toolRewrites && 'toolRewrites'].filter(Boolean)
    if (flags.length > 0) map.flags[file.path] = flags.join(',')
  }
  return { project: sorted(map.project), sources: sorted(map.sources), flags: sorted(map.flags) }
}

const goldenFile = (configuration: string, platform: string): string =>
  path.join(GOLDEN_DIR, `${configuration}.${platform}.json`)

describe('golden maps of the generated shells', () => {
  it('names every configuration once', () => {
    const names = CONFIGURATIONS.map(c => c.name)
    expect(new Set(names).size).toBe(names.length)
  })

  for (const configuration of CONFIGURATIONS) {
    for (const platform of PLATFORM_NAMES) {
      it(`${configuration.name} on ${platform}`, () => {
        const files = generate(configuration, platform)
        for (const file of files) {
          if (typeof file.content !== 'string') continue
          // No directive or token of the real files reaches a generated file.
          expect([file.path, /__WEAR_TOKEN_|#wear /.test(file.content)]).toEqual([file.path, false])
        }
        const actual = goldenMap(files)
        const file = goldenFile(configuration.name, platform)
        if (UPDATE) {
          fs.mkdirSync(GOLDEN_DIR, { recursive: true })
          fs.writeFileSync(file, `${JSON.stringify(actual, null, 2)}\n`)
          return
        }
        expect(fs.existsSync(file)).toBe(true)
        const expected = JSON.parse(fs.readFileSync(file, 'utf8')) as GoldenMap
        expect(actual).toEqual(expected)
      })
    }
  }

  it('has no stored map without a configuration', () => {
    if (UPDATE || !fs.existsSync(GOLDEN_DIR)) return
    const known = new Set(
      CONFIGURATIONS.flatMap(c => PLATFORM_NAMES.map(p => path.basename(goldenFile(c.name, p)))),
    )
    expect(fs.readdirSync(GOLDEN_DIR).filter(name => !known.has(name))).toEqual([])
  })

  it('generates the same output twice', () => {
    for (const platform of PLATFORM_NAMES) {
      const configuration = CONFIGURATIONS[1]
      expect(goldenMap(generate(configuration, platform))).toEqual(
        goldenMap(generate(configuration, platform)),
      )
    }
  })
})
