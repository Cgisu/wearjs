import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { addPlatform, platformContext } from './commands/add'
import { GENERATED_LIST } from './commands/shell'
import { syncProject } from './commands/sync'
import { CONFIG_FILE, writeConfig, type WearConfig } from './config'
import { getPlatformDefinition, type PlatformName } from './platforms'
import { APP_YML } from './platforms/watchos'
import { APP_GRADLE, APP_MANIFEST, KEYSTORE_PROPERTIES } from './platforms/wearos'
import { installWorkspacePlugins } from '../test/workspace-plugins'

/**
 * Who owns each file of a platform folder. Every file that `wear add` or
 * `wear sync` writes is either managed (in `.wear/generated.json`, rewritten
 * by sync) or in one of the lists below, so a new generated file cannot be
 * left out of sync's record by accident.
 */

/**
 * The files the CLI writes once (`scaffold`) and never overwrites, and why
 * each belongs to the app.
 */
const STARTER_TEST =
  "the tests of the starter app's own screens, which the developer changes with the app or removes"

const APP_OWNED: Record<PlatformName, Record<string, string>> = {
  watchos: {
    'Native/AppPlugins.swift': "the app's own native plugin handlers (registerAppPlugins)",
    'Companion/CompanionApp.swift':
      'the screen of the companion iPhone app, a sample for the app to change',
    'UITests/RenderInteractionUITests.swift': STARTER_TEST,
  },
  wearos: {
    'app/src/main/java/wearjs/app/AppPlugins.kt':
      "the app's own native plugin handlers (registerAppPlugins)",
    'phone/src/main/java/wearjs/phone/MainActivity.kt':
      'the launcher screen of the phone app, a sample for the app to change',
    'app/src/androidTest/java/wearjs/shell/RenderInteractionTest.kt': STARTER_TEST,
  },
}

/**
 * The classes each app-owned test file may declare: the tests of the starter
 * app's screens, and nothing of the shell's.
 */
const STARTER_TEST_CLASSES: Record<string, string[]> = {
  'UITests/RenderInteractionUITests.swift': ['RenderInteractionUITests'],
  'app/src/androidTest/java/wearjs/shell/RenderInteractionTest.kt': ['RenderInteractionTest'],
}

/** Text of the starter app's screens, which no managed file may wait for. */
const STARTER_TEXT = ['Workouts', 'Outdoor Run']

/**
 * The app's own files that the CLI reads and never writes: native settings
 * added to the generated projects, and the release signing settings.
 */
const APP_FILES_NEVER_WRITTEN: Record<PlatformName, string[]> = {
  watchos: [APP_YML],
  wearos: [
    `app/${APP_GRADLE}`,
    `app/${APP_MANIFEST}`,
    APP_GRADLE,
    APP_MANIFEST,
    KEYSTORE_PROPERTIES,
  ],
}

/** A test source of a shell. */
const TEST_SOURCE =
  /^(UnitTests|UITests)\/|^(app|phone)\/src\/(test|androidTest|testDebug|testMeasure)\//

/** Written by `wear sync` itself, not by a generator: the record and the bundle. */
const SYNC_RECORDS = (platform: PlatformName): string[] => [
  GENERATED_LIST,
  `${getPlatformDefinition(platform).appAssetDir}/app.js`,
]

/**
 * The shell's sources and the test sources of each shell; none of them may
 * belong to the app except the starter app's tests.
 */
const SHELL_SOURCE =
  /^(Sources|UnitTests|UITests)\/|^app\/src\/main\/java\/wearjs\/shell\/|^(app|phone)\/src\/(test|androidTest|testDebug|testMeasure)\//

const FIXTURE_DIR = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '.github',
  'fixtures',
  'all-capabilities',
)
const fixtureConfig = (): WearConfig =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'wear.config.json'), 'utf8')) as WearConfig

interface Case {
  name: string
  /** Built-in plugin packages installed; every one when absent. */
  packages?: string[]
  /** The configuration; the starter's when absent. */
  config?: () => WearConfig
}

const CASES: Case[] = [
  { name: 'default', packages: [] },
  { name: 'default-with-plugins' },
  { name: 'all-capabilities', config: fixtureConfig },
  {
    name: 'all-capabilities-rhino',
    config: () => {
      const fixture = fixtureConfig()
      return { ...fixture, wearos: { ...fixture.wearos, engine: 'rhino' } }
    },
  },
]

const makeProject = (c: Case): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-owner-'))
  initProject({ projectDir: dir, appName: 'Owner Watch', appId: 'com.example.owner' })
  if (c.packages === undefined) installWorkspacePlugins(dir)
  else if (c.packages.length > 0) installWorkspacePlugins(dir, ...c.packages)
  // The bundle is not what this checks: an app without imports.
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  if (c.config) {
    writeConfig(dir, c.config())
    fs.copyFileSync(
      path.join(FIXTURE_DIR, 'google-services.json'),
      path.join(dir, 'google-services.json'),
    )
  }
  return dir
}

const filesUnder = (root: string, dir = root): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(root, full) : [path.relative(root, full)]
  })

const listed = (platformDir: string): string[] =>
  JSON.parse(fs.readFileSync(path.join(platformDir, GENERATED_LIST), 'utf8')).files

describe('every file of a platform folder is managed or app-owned', () => {
  describe.each(CASES)('$name', c => {
    let dir: string
    beforeAll(() => {
      dir = makeProject(c)
      expect(fs.existsSync(path.join(dir, CONFIG_FILE))).toBe(true)
    })
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

    it.each(['watchos', 'wearos'] as const)('%s', platform => {
      const platformDir = path.join(dir, 'platforms', platform)
      addPlatform(dir, platform)
      const afterAdd = filesUnder(platformDir)
      syncProject(dir, platform)
      const afterSync = filesUnder(platformDir)

      const managed = new Set(listed(platformDir))
      const appOwned = new Set(Object.keys(APP_OWNED[platform]))
      const records = new Set(SYNC_RECORDS(platform))
      const unaccounted = [...new Set([...afterAdd, ...afterSync])].filter(
        file => !managed.has(file) && !appOwned.has(file) && !records.has(file),
      )
      expect(unaccounted).toEqual([])

      // What the generator marks as written once is exactly the app-owned list.
      const definition = getPlatformDefinition(platform)
      const scaffolds = definition
        .generate(platformContext(dir, definition))
        .filter(file => file.scaffold)
        .map(file => file.path)
      expect(scaffolds.filter(file => !appOwned.has(file))).toEqual([])
      for (const file of scaffolds) {
        expect(managed.has(file)).toBe(false)
      }
      // Of the sources the shell builds and tests, only the starter app's tests
      // are the app's, and the app's own
      // settings files are never written.
      expect(scaffolds.filter(file => SHELL_SOURCE.test(file))).toEqual(
        Object.keys(STARTER_TEST_CLASSES).filter(file => file in APP_OWNED[platform]),
      )
      expect(
        afterSync.filter(
          file => SHELL_SOURCE.test(file) && !managed.has(file) && !(file in STARTER_TEST_CLASSES),
        ),
      ).toEqual([])
      // Managed tests do not depend on the app's content, and the app's own
      // tests hold no test of the shell.
      const text = (file: string): string => fs.readFileSync(path.join(platformDir, file), 'utf8')
      for (const file of [...managed].filter(file => TEST_SOURCE.test(file))) {
        for (const words of STARTER_TEXT) {
          expect({ file, text: text(file).includes(words) }).toEqual({ file, text: false })
        }
      }
      for (const file of scaffolds.filter(file => file in STARTER_TEST_CLASSES)) {
        const classes = [...text(file).matchAll(/^(?:final )?class (\w+)/gm)].map(m => m[1])
        expect(classes).toEqual(STARTER_TEST_CLASSES[file])
      }
      for (const file of APP_FILES_NEVER_WRITTEN[platform]) {
        expect(afterSync).not.toContain(file)
      }
    })
  })

  it('lists the shell test sources as managed files', () => {
    const dir = makeProject(CASES[2])
    try {
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      const watchos = listed(path.join(dir, 'platforms/watchos'))
      const wearos = listed(path.join(dir, 'platforms/wearos'))
      expect(watchos).toEqual(
        expect.arrayContaining([
          'UITests/RenderShellUITests.swift',
          'UnitTests/RenderTreeDecodeTests.swift',
        ]),
      )
      expect(wearos).toEqual(
        expect.arrayContaining([
          'app/src/androidTest/java/wearjs/shell/RenderShellTest.kt',
          'app/src/androidTest/java/wearjs/shell/WearBundleSmokeTest.kt',
          'app/src/test/java/wearjs/shell/RenderTreeParseTest.kt',
          'app/src/testDebug/java/wearjs/shell/WearDevChannelTest.kt',
          'app/src/testMeasure/java/wearjs/shell/WearMeasureTest.kt',
          'phone/src/test/java/wearjs/shell/WearPhoneLinkCodecTest.kt',
        ]),
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
