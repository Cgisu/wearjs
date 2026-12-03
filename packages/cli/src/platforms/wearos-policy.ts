/**
 * Plain-JVM Kotlin of the Wear OS shell that the runtime's limits rest on:
 * the host matching rule of `network.allow`, the bound on fetch response
 * bodies and what reaches logcat. It uses no Android API, so the local JVM
 * tests exercise it directly; the engine's own sandbox and limits are tested
 * through WearContextFactory and wearEvaluate (WearEngineTest).
 */
import { wearErrorsKt, wearErrorsTestKt } from './error-codes'
import { IMAGE_CACHE_CAPACITY, MAX_FETCH_BODY_BYTES } from './watchos-policy'
import { MAX_INTERPRETER_DEPTH, SHELL_PACKAGE, STACK_OVERFLOW_MESSAGE } from './wearos-kotlin'
import { renderNativeFile, withKotlinPackage } from './native-files'

export const wearPolicyKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/main/WearPolicy.kt', {
      tokens: {
        MAX_FETCH_BODY_BYTES: String(MAX_FETCH_BODY_BYTES),
        IMAGE_CACHE_CAPACITY: String(IMAGE_CACHE_CAPACITY),
        WEAR_ERRORS: wearErrorsKt(),
      },
    }),
    packageName,
  )

export const wearPolicyTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/test/WearPolicyTest.kt', {
      tokens: {
        IMAGE_CACHE_CAPACITY: String(IMAGE_CACHE_CAPACITY),
        WEAR_ERRORS_TESTS: wearErrorsTestKt(),
      },
    }),
    packageName,
  )

/** The engine sandbox and limits, through the same factory and evaluation boundary the runtime uses. */
export const wearEngineTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/test/WearEngineTest.kt', {
      tokens: {
        HALF_INTERPRETER_DEPTH: String(MAX_INTERPRETER_DEPTH / 2),
        STACK_OVERFLOW_MESSAGE: STACK_OVERFLOW_MESSAGE,
      },
    }),
    packageName,
  )
