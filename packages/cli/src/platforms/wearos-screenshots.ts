import * as path from 'path'
import { listNativeFiles, NATIVE_DIR, readNativeBinary, readNativeFile } from './native-files'
import { COMPOSE_UI_VERSION } from './wearos'

/**
 * The screenshot tests of the Wear OS renderer, a check of this repository:
 * Robolectric draws the render-tree screen on the JVM with the platform's
 * native graphics and Roborazzi compares each screen with a reference image,
 * the setup of the screenshot tests in the Wear OS documentation
 * (developer.android.com/training/wearables/compose/screen-size). The test
 * (`native/wearos/test/RenderTreeScreenshotTest.kt`) and the reference images
 * (`native/wearos/screenshots/`) are never written to a generated project:
 * `scripts/screenshots-wearos.mjs` adds them, with the Gradle lines below, to a
 * scratch project and runs them there.
 */

/**
 * Roborazzi 1.60.0, with which the reference images were recorded. Later
 * releases carry Kotlin 2.3 metadata, which the shell's Kotlin compiler reads
 * since Kotlin 2.5; moving to one is a change of its own.
 */
export const ROBORAZZI_VERSION = '1.60.0'

/** Robolectric 4.18.1, which runs the API 34 the test uses. */
export const ROBOLECTRIC_VERSION = '4.18.1'

/** The test in the debug unit-test source set, where ui-test-manifest declares the activity of the compose rule. */
export const SCREENSHOT_TEST_PATH =
  'app/src/testDebug/java/wearjs/shell/RenderTreeScreenshotTest.kt'

/** Where the test reads and records the images, in the project's platform folder. */
export const SCREENSHOT_DIR = 'app/src/testDebug/screenshots'

/** The reference images in this repository. */
export const REFERENCE_DIR = path.join(NATIVE_DIR, 'wearos', 'screenshots')

/** The test classes, for `--tests`. */
export const SCREENSHOT_TEST_FILTER = 'wearjs.shell.RenderTreeScreenshot*'

/** The Gradle properties that record the images instead of comparing them. */
export const RECORD_PROPERTIES = ['-Proborazzi.test.verify=false', '-Proborazzi.test.record=true']

/** Inserts `addition` after (or before) the one line of `text` that equals `line`. */
const insertAt = (
  file: string,
  text: string,
  line: string,
  addition: string,
  where: 'after' | 'before',
): string => {
  const lines = text.split('\n')
  const found = lines.flatMap((each, index) => (each === line ? [index] : []))
  if (found.length !== 1) {
    throw new Error(`${file}: expected one line "${line}", found ${found.length}`)
  }
  const at = found[0] + (where === 'after' ? 1 : 0)
  return [
    ...lines.slice(0, at),
    ...addition.replace(/\n$/, '').split('\n'),
    ...lines.slice(at),
  ].join('\n')
}

/**
 * The files of a Wear OS platform folder with the screenshot tests added:
 * the Roborazzi Gradle plugin, the test options and dependencies of the debug
 * unit tests, `roborazzi.test.verify=true` (so `testDebugUnitTest` compares),
 * the test and the reference images. `read` gives a file of the generated
 * project.
 */
export const screenshotSetup = (
  read: (file: string) => string,
): { path: string; content: string | Buffer }[] => [
  {
    path: 'build.gradle',
    content: insertAt(
      'build.gradle',
      read('build.gradle'),
      `  id 'org.jetbrains.kotlin.plugin.compose' version '${kotlinVersionOf(read('build.gradle'))}' apply false`,
      `  id 'io.github.takahirom.roborazzi' version '${ROBORAZZI_VERSION}' apply false`,
      'after',
    ),
  },
  {
    path: 'app/build.gradle',
    content: [
      (text: string) =>
        insertAt(
          'app/build.gradle',
          text,
          "  id 'org.jetbrains.kotlin.plugin.compose'",
          "  id 'io.github.takahirom.roborazzi'",
          'after',
        ),
      (text: string) =>
        insertAt(
          'app/build.gradle',
          text,
          '  compileOptions {',
          // Robolectric reads the app's merged resources and assets. Its
          // VMRuntime shadow reads a direct buffer's address by reflection,
          // which the curved text of the time needs on API 34 and the JDK
          // allows only with java.nio opened to it.
          "  testOptions {\n    unitTests {\n      includeAndroidResources = true\n      all {\n        jvmArgs '--add-opens=java.base/java.nio=ALL-UNNAMED'\n      }\n    }\n  }",
          'before',
        ),
      (text: string) =>
        insertAt(
          'app/build.gradle',
          text,
          "  testImplementation 'org.json:json:20240303'",
          [
            `  testDebugImplementation 'org.robolectric:robolectric:${ROBOLECTRIC_VERSION}'`,
            `  testDebugImplementation 'io.github.takahirom.roborazzi:roborazzi:${ROBORAZZI_VERSION}'`,
            `  testDebugImplementation 'io.github.takahirom.roborazzi:roborazzi-compose:${ROBORAZZI_VERSION}'`,
            `  testDebugImplementation 'androidx.compose.ui:ui-test-junit4:${COMPOSE_UI_VERSION}'`,
          ].join('\n'),
          'after',
        ),
    ].reduce((text, step) => step(text), read('app/build.gradle')),
  },
  {
    path: 'gradle.properties',
    content: `${read('gradle.properties').replace(/\n?$/, '\n')}roborazzi.test.verify=true\n`,
  },
  {
    path: SCREENSHOT_TEST_PATH,
    content: readNativeFile('wearos/test/RenderTreeScreenshotTest.kt'),
  },
  ...listNativeFiles('wearos/screenshots').map(file => ({
    path: `${SCREENSHOT_DIR}/${file}`,
    content: readNativeBinary(`wearos/screenshots/${file}`),
  })),
]

/** The Kotlin version the root build script pins for the Compose compiler plugin. */
const kotlinVersionOf = (rootBuild: string): string => {
  const match = /id 'org\.jetbrains\.kotlin\.plugin\.compose' version '([^']+)'/.exec(rootBuild)
  if (!match) throw new Error('build.gradle: no version of the Compose compiler plugin')
  return match[1]
}
