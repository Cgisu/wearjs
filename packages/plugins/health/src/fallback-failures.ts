import { defineFailures, type FailureSpec } from '@wearjs/core'

/**
 * The entries of `HEALTH_FAILURES` that the development fallback raises as
 * well: a pause or a resume without a workout. `DevHealth` builds its errors
 * from {@link FALLBACK_FAILURES}, a table of these entries alone, so that a
 * release bundle, which keeps the fallback, does not carry the whole table.
 */
export const FALLBACK_SPECS = {
  pauseNoWorkout: {
    code: 'NATIVE_ERROR',
    message: 'Health.pauseWorkout failed: no workout is running',
    sites: ['watchos', 'wearos', 'dev'],
  },
  resumeNoWorkout: {
    code: 'NATIVE_ERROR',
    message: 'Health.resumeWorkout failed: no workout is running',
    sites: ['watchos', 'wearos', 'dev'],
  },
} as const satisfies Record<string, FailureSpec>

/** The failures `DevHealth` raises, with the codes and messages of `HEALTH_FAILURES`. */
export const FALLBACK_FAILURES = defineFailures('Health', FALLBACK_SPECS)
