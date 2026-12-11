/**
 * Foundation-only Swift of the watchOS shell that the runtime's limits rest
 * on: the thread that runs JavaScript, the network policy (the host rule of
 * `network.allow`, the forms of URL text it refuses, the request check, the
 * redirect step and the session configuration of a fetch), the bound on
 * fetch response bodies and the bound on decoded images. It has no watch
 * frameworks, so the unit-test target compiles it in and the same tests
 * also build and run on a Mac
 * (engine-limits.spec.ts), with the bridge types (`WearBridgeTypes.swift`)
 * and the generated constants (`WearGenerated.swift`) the tests also cover.
 */
import { readNativeFile, renderNativeFile } from './native-files'
import { swiftString } from './shell-constants'

/** Decoded bundled images each renderer keeps; the least recently drawn goes first. */
export const IMAGE_CACHE_CAPACITY = 16

/** The largest response body `fetch` reads, in every shell; the same bound as a development script. */
export const MAX_FETCH_BODY_BYTES = 8 * 1024 * 1024

/** Stack of the thread that runs JavaScript on watchOS. */
export const JS_THREAD_STACK_BYTES = 4 * 1024 * 1024

export const wearPolicySwift = renderNativeFile('watchos/Sources/WearPolicy.swift', {
  tokens: {
    MAX_FETCH_BODY_BYTES: String(MAX_FETCH_BODY_BYTES),
    JS_THREAD_STACK_MIB: String(JS_THREAD_STACK_BYTES / (1024 * 1024)),
    JS_THREAD_STACK_BYTES: String(JS_THREAD_STACK_BYTES),
    IMAGE_CACHE_CAPACITY: String(IMAGE_CACHE_CAPACITY),
  },
})

/** The result and failure types of plugin handlers, and the arguments of calls into the script. */
export const wearBridgeTypesSwift = readNativeFile('watchos/Sources/WearBridgeTypes.swift')

/**
 * The network-policy cases every shell and the preview are tested with, as
 * one line of JSON: host rules, the forms of URL text the policy refuses,
 * request URLs in release and debug builds, and redirects that leave the
 * origin or not. The shells' policy tests embed the text.
 */
export const networkPolicyCases = (): string =>
  JSON.stringify(JSON.parse(readNativeFile('shared/network-policy-cases.json')))

export const wearPolicyTestsSwift = renderNativeFile('watchos/UnitTests/WearPolicyTests.swift', {
  tokens: {
    IMAGE_CACHE_CAPACITY: String(IMAGE_CACHE_CAPACITY),
    NETWORK_POLICY_CASES: swiftString(networkPolicyCases()),
  },
})
