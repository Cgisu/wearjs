/**
 * Plain-JVM Kotlin of the Wear OS shell that the runtime's limits rest on:
 * the network policy (the host rule of `network.allow`, the forms of URL
 * text it refuses, the request check and the redirect step), the bound on
 * fetch response bodies and what reaches logcat. It uses no Android API, so
 * the local JVM tests exercise it directly; the engine's own sandbox and
 * limits are tested through WearContextFactory, wearEvaluate and wearCall
 * (WearEngineTest, WearEngineCallTest).
 */
import { IMAGE_CACHE_CAPACITY, MAX_FETCH_BODY_BYTES, networkPolicyCases } from './watchos-policy'
import { kotlinString } from './shell-constants'
import { MAX_INTERPRETER_DEPTH, SHELL_PACKAGE, STACK_OVERFLOW_MESSAGE } from './wearos-kotlin'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

export const wearPolicyKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/main/WearPolicy.kt', {
      tokens: {
        MAX_FETCH_BODY_BYTES: String(MAX_FETCH_BODY_BYTES),
        IMAGE_CACHE_CAPACITY: String(IMAGE_CACHE_CAPACITY),
      },
    }),
    packageName,
  )

export const wearPolicyTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    renderNativeFile('wearos/test/WearPolicyTest.kt', {
      tokens: {
        IMAGE_CACHE_CAPACITY: String(IMAGE_CACHE_CAPACITY),
        NETWORK_POLICY_CASES: kotlinString(networkPolicyCases()),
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

/**
 * Calls into the script by function reference (wearCall): argument values,
 * the drain of promise jobs, the deadline of an entry, unhandled rejections.
 */
export const wearEngineCallTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearEngineCallTest.kt'), packageName)

/** The project's own bootstrap.js and app/app.js, run in the engine with a host that answers every call. */
export const wearBundleSmokeTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/test/WearBundleSmokeTest.kt'), packageName)

/**
 * The same smoke test for a QuickJS project: the engine's native library cannot
 * run on the JVM, so the test is an instrumented one (`connectedDebugAndroidTest`).
 */
export const wearQuickJsBundleSmokeTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/quickjs/WearBundleSmokeTest.kt'), packageName)

/**
 * The execution limits of QuickJS through JNI (recursion, time, heap, nested
 * JSON) and the engine's use after each, for a QuickJS project; instrumented
 * like the smoke test, since the engine's native library cannot run on the JVM.
 */
export const wearQuickJsEngineLimitsTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/quickjs/WearEngineLimitsTest.kt'), packageName)
