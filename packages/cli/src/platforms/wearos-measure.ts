import { readNativeFile, withKotlinPackage } from './native-files'

/**
 * The measure variant of a Wear OS project: a build type `measure` with the
 * release settings, signed with the debug key, whose source set holds the
 * recorder (`WearMeasure`). The debug and release source sets hold a stand-in
 * with the same entry points that records nothing, so the shared sources
 * compile in every variant and only the measure build contains the recorder.
 */

/** Relative path of a variant's `WearMeasure.kt`. */
export const wearMeasurePath = (
  variant: 'debug' | 'release' | 'measure',
  packagePath: string,
): string => `app/src/${variant}/java/${packagePath}/WearMeasure.kt`

/** Relative path of the recorder's JVM tests: the measure unit-test source set, where the recorder exists. */
export const wearMeasureTestPath = (packagePath: string): string =>
  `app/src/testMeasure/java/${packagePath}/WearMeasureTest.kt`

/** The recorder of the measure variant. */
export const wearMeasureKt = (packageName: string): string =>
  withKotlinPackage(readNativeFile('wearos/measure/WearMeasure.kt'), packageName)

/** The stand-in of the debug and release variants. */
export const wearMeasureStandInKt = (packageName: string): string =>
  withKotlinPackage(readNativeFile('wearos/release/WearMeasure.kt'), packageName)

/** JVM tests for the recorder, run with `testMeasureUnitTest`. */
export const wearMeasureTestKt = (packageName: string): string =>
  withKotlinPackage(readNativeFile('wearos/measure/WearMeasureTest.kt'), packageName)

/** The artifact `assembleMeasure` writes. */
export const MEASURE_APK = 'app/build/outputs/apk/measure/app-measure.apk'
