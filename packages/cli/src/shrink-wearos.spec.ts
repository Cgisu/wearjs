import { getPlatformDefinition } from './platforms'
import { SHRINK_RULES_PATH } from './platforms/wearos-shrink'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * Code shrinking of the Wear OS app: the release build type and the measure
 * build type (which starts from it) turn on R8 and resource shrinking with
 * the optimize defaults and the generated rules file, and the rules file keeps
 * what the JNI layer of the engine reaches by name.
 */

const generated = (): Map<string, string> =>
  new Map(
    getPlatformDefinition('wearos')
      .generate({
        plugins: workspacePlugins(),
        projectDir: '/p',
        platformDir: '/p/platforms/wearos',
        config: {
          appId: 'com.example.probe',
          appName: 'Probe',
          appDir: 'app',
        },
      })
      .map(file => [file.path, file.content.toString()]),
  )

/** The text of one build type inside the `buildTypes` block. */
const buildType = (gradle: string, name: string): string => {
  const types = gradle.slice(gradle.indexOf('  buildTypes {'))
  const start = types.indexOf(`    ${name} {`)
  expect(start).toBeGreaterThan(-1)
  return types.slice(start, types.indexOf('\n    }\n', start))
}

describe('Wear OS code shrinking', () => {
  const files = generated()
  const gradle = files.get('app/build.gradle') as string
  const rules = files.get(SHRINK_RULES_PATH) as string

  it('turns R8 and resource shrinking on for the release build type', () => {
    const release = buildType(gradle, 'release')
    expect(release).toContain('minifyEnabled = true')
    expect(release).toContain('shrinkResources = true')
    expect(release).toContain(
      "proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'",
    )
  })

  it('shrinks the measure build type with the settings of the release build type', () => {
    const measure = buildType(gradle, 'measure')
    expect(measure).toContain('initWith release')
    expect(measure).not.toContain('minifyEnabled = false')
  })

  it('leaves the debug build type unshrunk', () => {
    expect(buildType(gradle, 'debug')).not.toContain('minifyEnabled')
  })

  it('writes the rules file of the app module', () => {
    expect(SHRINK_RULES_PATH).toBe('app/proguard-rules.pro')
    expect(rules).toBeDefined()
  })

  it('keeps what the JNI layer reaches by name, with no blanket rule', () => {
    expect(rules).toContain('-keep class wearjs.shell.WearQuickJs { *; }')
    expect(rules.match(/^-keep.*$/gm)).toHaveLength(1)
  })

  it('gives the phone module no rules file', () => {
    expect(files.has('phone/proguard-rules.pro')).toBe(false)
  })
})
