import * as fs from 'fs'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { NATIVE_DIR } from './platforms/native-files'
import * as screenshots from './platforms/wearos-screenshots'
import * as wearos from './platforms/wearos'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The wiring of the screenshot tests of the Wear OS renderer
 * (scripts/screenshots-wearos.mjs), without Gradle: a generated project has
 * none of them, the setup applies to the files the generator writes, and the
 * reference images are the ones the test draws.
 */

const generated = getPlatformDefinition('wearos').generate({
  plugins: workspacePlugins(),
  projectDir: '/p',
  platformDir: '/p/platforms/wearos',
  config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
})
const read = (file: string): string => {
  const found = generated.find(f => f.path === file)
  if (!found) throw new Error(`missing ${file}`)
  return found.content.toString()
}
const setup = screenshots.screenshotSetup(read)
const text = (file: string): string => {
  const found = setup.find(f => f.path === file)
  if (!found) throw new Error(`missing ${file}`)
  return found.content.toString()
}

const SCRIPT = path.join(__dirname, '..', 'scripts', 'screenshots-wearos.mjs')
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * The images the test records: each screen of the base class on each watch,
 * the round class's own on the 192 dp round one.
 */
const namesInTest = (): string[] => {
  const source = fs.readFileSync(
    path.join(NATIVE_DIR, 'wearos/test/RenderTreeScreenshotTest.kt'),
    'utf8',
  )
  const names = (part: string): string[] =>
    [...part.matchAll(/capture\("([a-z-]+)"/g)].map(match => match[1])
  /** The body of a class, up to the next declaration of a class. */
  const classBody = (name: string): string => {
    const start = source.search(new RegExp(`class ${name}\\b`))
    expect([name, start >= 0]).toEqual([name, true])
    const next = source.indexOf('\nclass ', start + 1)
    return source.slice(start, next < 0 ? undefined : next)
  }
  const base = names(classBody('RenderTreeScreenshotTest'))
  const roundOnly = names(classBody('RenderTreeScreenshotRoundTest'))
  for (const watch of ['RenderTreeScreenshotSquareTest', 'RenderTreeScreenshotLargeRoundTest']) {
    expect([watch, names(classBody(watch))]).toEqual([watch, []])
  }
  return [
    ...[...base, ...roundOnly].map(name => `round-${name}.png`),
    ...base.map(name => `square-${name}.png`),
    ...base.map(name => `large-round-${name}.png`),
  ].sort()
}

describe('the screenshot tests of the Wear OS renderer', () => {
  it('are not part of a generated project', () => {
    expect(
      generated.filter(
        f => /Screenshot/.test(f.path) || f.path.startsWith(screenshots.SCREENSHOT_DIR),
      ),
    ).toEqual([])
    for (const file of ['build.gradle', 'app/build.gradle', 'gradle.properties']) {
      expect(read(file)).not.toMatch(/roborazzi|robolectric|includeAndroidResources/)
    }
  })

  it('add the plugin, the debug unit-test dependencies and verify to the generated Gradle files', () => {
    expect(text('build.gradle')).toContain(
      `  id 'io.github.takahirom.roborazzi' version '${screenshots.ROBORAZZI_VERSION}' apply false\n`,
    )
    const app = text('app/build.gradle')
    expect(app).toContain(
      "  id 'org.jetbrains.kotlin.plugin.compose'\n  id 'io.github.takahirom.roborazzi'\n",
    )
    expect(app).toContain('  testOptions {\n    unitTests {\n      includeAndroidResources = true')
    // The curved text of the time reads a direct buffer's address on API 34.
    expect(app).toContain("        jvmArgs '--add-opens=java.base/java.nio=ALL-UNNAMED'\n")
    expect(app).toContain(
      `  testDebugImplementation 'org.robolectric:robolectric:${screenshots.ROBOLECTRIC_VERSION}'`,
    )
    expect(app).toContain(
      `  testDebugImplementation 'io.github.takahirom.roborazzi:roborazzi-compose:${screenshots.ROBORAZZI_VERSION}'`,
    )
    // Only the debug unit tests, where ui-test-manifest declares the compose rule's activity.
    expect(app).not.toMatch(/^\s*testImplementation .*(roborazzi|robolectric)/m)
    // Thirteen lines are added, and every line of the generated file stays, in its order.
    const generatedLines = read('app/build.gradle').split('\n')
    const lines = app.split('\n')
    expect(lines).toHaveLength(generatedLines.length + 13)
    let at = 0
    for (const line of lines) if (line === generatedLines[at]) at += 1
    expect(at).toBe(generatedLines.length)
    expect(text('gradle.properties')).toBe(
      `${read('gradle.properties')}roborazzi.test.verify=true\n`,
    )
    expect(text(screenshots.SCREENSHOT_TEST_PATH)).toContain('class RenderTreeScreenshotRoundTest')
  })

  it('have a reference image for every screen the test draws, and no other', () => {
    const images = setup.filter(f => f.path.startsWith(`${screenshots.SCREENSHOT_DIR}/`))
    expect(images.map(f => path.basename(f.path)).sort()).toEqual(namesInTest())
    for (const image of images) {
      expect((image.content as Buffer).subarray(0, 8)).toEqual(PNG_SIGNATURE)
    }
  })

  it('are run by the script through names the modules export', () => {
    const source = fs.readFileSync(SCRIPT, 'utf8')
    expect(source).toContain("'dist', 'platforms', 'wearos-screenshots.js'")
    for (const [, name] of source.matchAll(/[^\w-]screenshots\.([A-Za-z_]+)/g)) {
      expect([name, name in screenshots]).toEqual([name, true])
    }
    expect('GRADLE_WRAPPER_ARGS' in wearos).toBe(true)
  })

  it('stay out of the published package', () => {
    const files = (
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as {
        files: string[]
      }
    ).files
    expect(files).toEqual(
      expect.arrayContaining([
        '!native/wearos/screenshots',
        '!native/wearos/test/RenderTreeScreenshotTest.kt',
      ]),
    )
  })
})
