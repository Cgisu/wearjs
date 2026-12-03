/**
 * Swift sources of the Health plugin on watchOS, generated into the shell only
 * when `capabilities.health` is on, so no HealthKit symbol exists otherwise.
 * The model holds the decisions that need no HealthKit and is exercised by a
 * macOS driver; the source holds HealthKit itself.
 */

import { readNativeFile } from './native-files'

/** Names, units, value shapes and the workout state machine; no HealthKit. */
export const wearHealthModelSwift = readNativeFile('plugins/health/watchos/WearHealthModel.swift')

/** HealthKit authorization, workout session and builder, anchored queries, recovery. */
export const wearHealthSwift = readNativeFile('plugins/health/watchos/WearHealth.swift')
