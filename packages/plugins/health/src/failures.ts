import { defineFailures } from '@wearjs/core'
import { FALLBACK_SPECS } from './fallback-failures'

/** The failures of the `Health` plugin, with the code each one has on every platform. */
export const HEALTH_FAILURES = defineFailures('Health', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Health.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  notAvailable: {
    code: 'UNAVAILABLE',
    message: 'Health.{method} failed: health data is not available on this device',
    sites: ['watchos'],
  },
  requestPermissionsFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.requestPermissions failed: {reason}',
    sites: ['watchos'],
  },
  noScreen: {
    code: 'NATIVE_ERROR',
    message: 'Health.requestPermissions failed: the app has no screen to ask on',
    sites: ['wearos'],
  },
  startNeedsMetric: {
    code: 'INVALID_ARGUMENT',
    message: 'Health.startUpdates needs a metric: heartRate, steps or activeEnergy',
    sites: ['watchos', 'wearos'],
  },
  stopNeedsMetric: {
    code: 'INVALID_ARGUMENT',
    message: 'Health.stopUpdates needs a metric: heartRate, steps or activeEnergy',
    sites: ['watchos', 'wearos'],
  },
  metricNotGranted: {
    code: 'PERMISSION_DENIED',
    message:
      'Health.startUpdates failed: the permission for {metric} is not granted; call requestPermissions first',
    sites: ['wearos'],
  },
  metricNotInWorkout: {
    code: 'UNAVAILABLE',
    message: 'Health.startUpdates failed: {metric} is not available in this workout on this watch',
    sites: ['wearos'],
  },
  metricNeedsWorkout: {
    code: 'NATIVE_ERROR',
    message:
      'Health.startUpdates failed: {metric} is only available during a workout on Wear OS; call startWorkout first',
    sites: ['wearos'],
  },
  startUpdatesFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.startUpdates failed: {reason}',
    sites: ['wearos'],
  },
  readHeartRateFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.readHeartRate failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  notInFront: {
    code: 'NATIVE_ERROR',
    message: 'Health.readHeartRate failed: the app must be in front to read the sensor',
    sites: ['wearos'],
  },
  heartRateNotGranted: {
    code: 'PERMISSION_DENIED',
    message:
      'Health.readHeartRate failed: the heart-rate permission is not granted; call requestPermissions first',
    sites: ['wearos'],
  },
  noHeartRateSensor: {
    code: 'UNAVAILABLE',
    message: 'Health.readHeartRate failed: this watch cannot measure heart rate',
    sites: ['wearos'],
  },
  dailyNeedsMetrics: {
    code: 'INVALID_ARGUMENT',
    message:
      "Health.getDailyTotals needs metrics from steps, distance, energy, e.g. { metrics: ['steps'] }",
    sites: ['wearos'],
  },
  dailyNotGranted: {
    code: 'PERMISSION_DENIED',
    message: 'Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first',
    sites: ['watchos', 'wearos'],
  },
  dailyFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.getDailyTotals failed: {reason}',
    sites: ['watchos'],
  },
  startWorkoutNeedsActivity: {
    code: 'INVALID_ARGUMENT',
    message: 'Health.startWorkout needs an activity: running, walking, cycling, swimming or other',
    sites: ['watchos', 'wearos'],
  },
  workoutNoPermission: {
    code: 'PERMISSION_DENIED',
    message:
      'Health.startWorkout failed: no sensor permission is granted; call requestPermissions first',
    sites: ['wearos'],
  },
  workoutNotBegun: {
    code: 'NATIVE_ERROR',
    message: 'Health.startWorkout failed: the workout could not begin',
    sites: ['watchos'],
  },
  activityNotSupported: {
    code: 'UNAVAILABLE',
    message: 'Health.startWorkout failed: this watch does not support the {activity} activity',
    sites: ['wearos'],
  },
  startWorkoutFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.startWorkout failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  endWorkoutFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.endWorkout failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  pauseNoWorkout: FALLBACK_SPECS.pauseNoWorkout,
  pauseWorkoutFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.pauseWorkout failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  resumeNoWorkout: FALLBACK_SPECS.resumeNoWorkout,
  resumeWorkoutFailed: {
    code: 'NATIVE_ERROR',
    message: 'Health.resumeWorkout failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
})
