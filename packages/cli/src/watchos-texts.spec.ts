import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { checkBundle } from './commands/check'
import { runDoctor } from './commands/doctor-config'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import {
  CONFIG_FILE,
  ConfigError,
  loadConfig,
  projectHasWatchos,
  USAGE_PLACEHOLDERS,
  validateConfig,
  writeConfig,
  type WearConfig,
} from './config'
import { installWorkspacePlugins } from '../test/workspace-plugins'
import { cliVersion } from './version'

/**
 * A key under `watchos` that a capability makes required is required in a
 * project that has watchOS (`platforms/watchos`) and when watchOS is
 * generated; a text that is present is checked everywhere.
 */

const dirs: string[] = []
afterAll(() => dirs.forEach(dir => fs.rmSync(dir, { recursive: true, force: true })))

const makeProject = (config: Partial<WearConfig>): string => {
  // The plugins of the capabilities that are on, as a project's dependencies.
  const packages = Object.keys(config.capabilities ?? {}).map(key => `@wearjs/plugin-${key}`)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-texts-'))
  dirs.push(dir)
  initProject({ projectDir: dir, appName: 'Texts', appId: 'com.example.texts' })
  installWorkspacePlugins(dir, ...packages)
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  // The installed packages carry this CLI's version, as the doctor expects.
  for (const name of ['core', 'ui', 'wearx']) {
    const pkgDir = path.join(dir, 'node_modules', '@wearjs', name)
    fs.mkdirSync(pkgDir, { recursive: true })
    fs.writeFileSync(
      path.join(pkgDir, 'package.json'),
      JSON.stringify({ name: `@wearjs/${name}`, version: cliVersion() }),
    )
  }
  writeConfig(dir, { ...loadConfig(dir), ...config })
  return dir
}

const withWatchos = (dir: string): void => {
  fs.mkdirSync(path.join(dir, 'platforms', 'watchos'), { recursive: true })
}

const doctorProblems = (dir: string): string[] =>
  (
    JSON.parse(
      runDoctor(
        dir,
        { checker: () => false, nodeVersion: 'v22.1.0', listTracked: () => [] },
        { json: true },
      ).lines[0],
    ).config as { id: string; level: string }[]
  )
    .filter(finding => finding.level === 'problem')
    .map(finding => finding.id)

const thrown = (run: () => unknown): ConfigError => {
  try {
    run()
  } catch (error) {
    return error as ConfigError
  }
  throw new Error('did not throw')
}

const HEALTH_ERROR =
  'capabilities.health is true, so watchos.healthShareUsageDescription is required: the permission prompt on the watch shows this text and App Review rejects an app without it. ' +
  'Add "healthShareUsageDescription" under "watchos" in wear.config.json, saying what the app reads or saves and why.'

describe('health without watchOS texts', () => {
  const config = { capabilities: { health: true } }

  it('loads, syncs, checks and passes the doctor in a project with Wear OS only', () => {
    const dir = makeProject(config)
    addPlatform(dir, 'wearos')
    expect(projectHasWatchos(dir)).toBe(false)
    expect(loadConfig(dir).capabilities?.health).toBe(true)
    expect(() => syncProject(dir)).not.toThrow()
    expect(checkBundle(dir)).toEqual({ errors: [], warnings: [] })
    expect(doctorProblems(dir)).toEqual([])
  })

  it('loads in a project with no platform yet', () => {
    const dir = makeProject(config)
    expect(() => loadConfig(dir)).not.toThrow()
    expect(doctorProblems(dir)).toEqual([])
  })

  it('is refused as today where the project has watchOS', () => {
    const dir = makeProject(config)
    addPlatform(dir, 'wearos')
    withWatchos(dir)
    expect(projectHasWatchos(dir)).toBe(true)
    const error = thrown(() => loadConfig(dir))
    expect(error.message).toBe(HEALTH_ERROR)
    expect(error.path).toEqual(['watchos', 'healthShareUsageDescription'])
    expect(error.edits).toEqual([
      {
        path: ['watchos', 'healthShareUsageDescription'],
        value: USAGE_PLACEHOLDERS.healthShareUsageDescription,
      },
      {
        path: ['watchos', 'healthUpdateUsageDescription'],
        value: USAGE_PLACEHOLDERS.healthUpdateUsageDescription,
      },
    ])
    expect(() => syncProject(dir)).toThrow(HEALTH_ERROR)
    expect(doctorProblems(dir)).toEqual(['config-invalid'])
  })

  it('stops "wear add watchos" before anything is written', () => {
    const dir = makeProject(config)
    addPlatform(dir, 'wearos')
    const before = fs.readdirSync(path.join(dir, 'platforms')).sort()
    const error = thrown(() => addPlatform(dir, 'watchos'))
    expect(error.message).toBe(HEALTH_ERROR)
    expect(error.path).toEqual(['watchos', 'healthShareUsageDescription'])
    expect(error.fix).toContain('"healthShareUsageDescription" and "healthUpdateUsageDescription"')
    expect(error.edits).toHaveLength(2)
    expect(fs.existsSync(path.join(dir, 'platforms', 'watchos'))).toBe(false)
    expect(fs.readdirSync(path.join(dir, 'platforms')).sort()).toEqual(before)
  })

  it('adds watchOS once the texts are there', () => {
    const dir = makeProject({
      ...config,
      watchos: {
        healthShareUsageDescription: 'Reads your heart rate.',
        healthUpdateUsageDescription: 'Saves your workouts.',
      },
    })
    expect(() => addPlatform(dir, 'watchos')).not.toThrow()
    expect(projectHasWatchos(dir)).toBe(true)
  })

  it.each([false, true])('refuses a placeholder text (watchOS present: %s)', present => {
    const dir = makeProject({
      ...config,
      watchos: {
        healthShareUsageDescription: USAGE_PLACEHOLDERS.healthShareUsageDescription,
        healthUpdateUsageDescription: 'Saves your workouts.',
      },
    })
    if (present) withWatchos(dir)
    const error = thrown(() => loadConfig(dir))
    expect(error.message).toContain('still holds placeholder text')
    expect(error.path).toEqual(['watchos', 'healthShareUsageDescription'])
  })

  it.each([false, true])('refuses an empty or mistyped text (watchOS present: %s)', present => {
    const dir = makeProject(config)
    if (present) withWatchos(dir)
    const file = path.join(dir, CONFIG_FILE)
    for (const text of ['   ', 3]) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      raw.watchos = { healthUpdateUsageDescription: text }
      fs.writeFileSync(file, JSON.stringify(raw))
      expect(() => loadConfig(dir)).toThrow(
        'watchos.healthUpdateUsageDescription must be a non-empty string',
      )
    }
  })

  it('keeps the strict reading where no project directory is known', () => {
    expect(() =>
      validateConfig({ appId: 'com.example.a', appName: 'A', appDir: 'app', ...config }),
    ).toThrow(HEALTH_ERROR)
    expect(() =>
      validateConfig(
        { appId: 'com.example.a', appName: 'A', appDir: 'app', ...config },
        { watchos: false },
      ),
    ).not.toThrow()
  })
})

describe.each([
  {
    capability: 'motion',
    key: 'motionUsageDescription',
    message:
      'capabilities.motion needs watchos.motionUsageDescription: the text the motion permission prompt shows',
  },
  {
    capability: 'location',
    key: 'locationUsageDescription',
    message:
      'capabilities.location needs watchos.locationUsageDescription: the text the location permission prompt shows',
  },
  {
    capability: 'sessions',
    key: 'sessionType',
    message:
      'capabilities.sessions needs watchos.sessionType for watchOS: one of self-care, mindfulness, physical-therapy, chosen by what the app is for',
  },
])('$capability without its watchOS key', ({ capability, key, message }) => {
  // The Wear OS project of sessions needs its own text, which stays required.
  const config: Partial<WearConfig> = {
    capabilities: { [capability]: true },
    ...(capability === 'sessions'
      ? { wearos: { sessionDescription: 'Keeps a timer running.' } }
      : {}),
  }

  it('is no error in a project with Wear OS only', () => {
    const dir = makeProject(config)
    addPlatform(dir, 'wearos')
    expect(() => loadConfig(dir)).not.toThrow()
    expect(() => syncProject(dir)).not.toThrow()
    expect(doctorProblems(dir)).toEqual([])
  })

  it('stops "wear add watchos" before anything is written', () => {
    const dir = makeProject(config)
    addPlatform(dir, 'wearos')
    expect(thrown(() => addPlatform(dir, 'watchos')).message).toBe(message)
    expect(fs.existsSync(path.join(dir, 'platforms', 'watchos'))).toBe(false)
  })

  it('stops the sync of a project that has watchOS, with the same message', () => {
    const dir = makeProject(config)
    addPlatform(dir, 'wearos')
    withWatchos(dir)
    expect(() => syncProject(dir)).toThrow(message)
  })

  if (key !== 'sessionType') {
    it('refuses a placeholder text in every project', () => {
      for (const present of [false, true]) {
        const dir = makeProject({
          ...config,
          watchos: { [key]: `${USAGE_PLACEHOLDERS[key as keyof typeof USAGE_PLACEHOLDERS]}` },
        })
        if (present) withWatchos(dir)
        expect(thrown(() => loadConfig(dir)).message).toContain('still holds placeholder text')
      }
    })
  }
})

describe('keys that Wear OS needs stay required', () => {
  it('sessions asks for wearos.sessionDescription in a project with Wear OS only', () => {
    const dir = makeProject({ capabilities: { sessions: true } })
    expect(() => addPlatform(dir, 'wearos')).toThrow(
      'capabilities.sessions needs wearos.sessionDescription',
    )
    expect(fs.existsSync(path.join(dir, 'platforms', 'wearos'))).toBe(false)
  })
})
