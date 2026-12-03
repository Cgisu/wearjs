// The run itself: a health workout that keeps the app running with the
// wrist down, the samples it delivers, a clock, laps, and the spoken cues.
// Also the latest heart rate that Today shows.
import { Health, type HealthMetric, type HealthSample } from '@wearjs/plugin-health'
import { hasMeasuredSteps, intervalAt, planOrFree, type PlanId } from './plans'
import { elapsedOf, history, LAP_METERS, pulse, recordOf, run } from './stores'
import { lapAnnouncement, spokenDuration, stepAnnouncement } from './format'
import { splitLaps } from './run-math'
import { announce, buzz, checkVoice, hush } from './voice'
import { codeOf, isDisabled, messageOf } from './errors'
import { sendRun } from './account'

const METRICS: HealthMetric[] = ['heartRate', 'steps']

/**
 * A run shorter than this ends its workout without saving it to Health, so
 * trying the app (Start, then End run) leaves nothing in the user's records.
 * It is still kept in the history on the watch.
 */
export const MIN_SAVED_WORKOUT_MS = 60 * 1000

/** How old a heart rate Today shows may be. */
const HEART_RATE_MAX_AGE_MS = 60 * 60 * 1000

let ticker: ReturnType<typeof setInterval> | undefined
let streaming: HealthMetric[] = []
let saveWorkout = true

const running = (): boolean => run.getState().status === 'running'

/** Listen to the health plugin once, for every run. */
export function initCoach(): void {
  Health.addListener('sample', sample => onSample(sample)).catch(error =>
    console.warn(`health samples: ${messageOf(error)}`),
  )
  Health.addListener('workout', ({ active }) => onWorkout(active)).catch(error =>
    console.warn(`health workouts: ${messageOf(error)}`),
  )
}

function onSample(sample: HealthSample): void {
  if (sample.metric === 'heartRate') pulse.actions.update({ bpm: sample.value, status: 'reading' })
  if (!running()) return
  if (sample.metric === 'heartRate') run.actions.heartRate(sample.value)
  if (sample.metric === 'steps') run.actions.steps(sample.value, sample.timestamp)
}

function onWorkout(active: boolean): void {
  if (active && !running()) {
    // A workout this app started before it was relaunched: the run it
    // belonged to is gone, so end it and keep what Health recorded.
    Health.endWorkout({ save: true }).catch(error => console.warn(messageOf(error)))
  } else if (!active && running() && run.getState().workout === 'on') {
    // Another app started a workout, or the system ended this one.
    run.actions.workout('off')
    run.actions.notice('The watch ended the workout; the clock keeps going.')
  }
}

/**
 * The heart rate Today shows: the latest one the watch has, read only when
 * reading was allowed. Permission is asked during the first run, not here;
 * after a run, a permission this launch has no answer for yet is asked
 * again, which shows no prompt when the user decided before. A refusal is
 * never asked again.
 */
export async function readTodayHeartRate(): Promise<void> {
  try {
    let status = (await Health.checkPermissions()).heartRate
    if (status === 'prompt' && history.getState().runs.length > 0) {
      status = (await Health.requestPermissions({ read: ['heartRate'] })).heartRate
    }
    if (status !== 'granted') {
      pulse.actions.update({ status: status === 'denied' ? 'denied' : 'notAsked' })
      return
    }
    const reading = await Health.readHeartRate({ maxAgeMs: HEART_RATE_MAX_AGE_MS })
    if (reading) pulse.actions.update({ bpm: reading.bpm, status: 'reading' })
    else if (pulse.getState().bpm === 0) pulse.actions.update({ status: 'reading' })
  } catch (error) {
    const code = codeOf(error)
    const status =
      code === 'DISABLED' ? 'off' : code === 'PERMISSION_DENIED' ? 'denied' : 'notAsked'
    pulse.actions.update({ status })
    if (status === 'notAsked') console.warn(`heart rate: ${messageOf(error)}`)
  }
}

/** Start a run: the clock at once, the workout and sensors as they answer. */
export function startRun(planId: PlanId): void {
  if (running()) return
  const startedAt = Date.now()
  run.actions.start({ runId: `run-${startedAt}`, planId, startedAt })
  ticker = setInterval(() => run.actions.tick(Date.now()), 1000)
  buzz('start')
  checkVoice()
  startWorkout().catch(error => console.warn(`workout: ${messageOf(error)}`))
}

/** Without a step count a measured step cannot end by itself: Lap ends it. */
function noStepCount(): void {
  if (hasMeasuredSteps(planOrFree(run.getState().planId))) {
    run.actions.notice('Press Lap at the end of each run step.')
  }
}

async function startWorkout(): Promise<void> {
  let granted: HealthMetric[] = []
  try {
    const permissions = await Health.requestPermissions({ read: METRICS })
    granted = METRICS.filter(metric => permissions[metric] === 'granted')
  } catch (error) {
    run.actions.workout('unavailable')
    run.actions.notice(
      isDisabled(error)
        ? 'Health is off in this build: no heart rate or distance.'
        : 'No health data: no heart rate or distance.',
    )
    if (!isDisabled(error)) console.warn(`health permission: ${messageOf(error)}`)
    noStepCount()
    return
  }
  if (granted.indexOf('heartRate') < 0) run.actions.notice('Heart rate not allowed.')
  if (granted.indexOf('steps') < 0) {
    run.actions.notice('Steps not allowed: no distance or pace.')
    noStepCount()
  }
  if (!running()) return

  try {
    await Health.startWorkout({ activity: 'running' })
    run.actions.workout('on')
  } catch (error) {
    // The watch cannot record a running workout, or one is already running.
    run.actions.workout('unavailable')
    run.actions.notice('No workout: the run stops when the screen turns off.')
    console.warn(`start workout: ${messageOf(error)}`)
  }
  if (!running()) return endWorkout()

  for (const metric of METRICS.filter(name => granted.indexOf(name) >= 0)) {
    try {
      await Health.startUpdates({ metric })
      streaming = streaming.concat([metric])
    } catch (error) {
      run.actions.notice(metric === 'steps' ? 'No step count: no distance.' : 'No heart rate.')
      if (metric === 'steps') noStepCount()
      console.warn(`${metric}: ${messageOf(error)}`)
    }
  }
}

async function endWorkout(): Promise<void> {
  const metrics = streaming
  streaming = []
  for (const metric of metrics) {
    await Health.stopUpdates({ metric }).catch(error => console.warn(messageOf(error)))
  }
  if (run.getState().workout === 'on') {
    run.actions.workout('off')
    await Health.endWorkout({ save: saveWorkout }).catch(error => console.warn(messageOf(error)))
  }
}

/** The Lap button: a lap ends now. */
export function lap(): void {
  if (running()) run.actions.lap(Date.now())
}

/**
 * Finish the run: the record is kept at once, so a screen can show it in
 * the same handler; the workout, the voice and the upload follow.
 */
export function finishRun(): string | undefined {
  if (!running()) return undefined
  if (ticker !== undefined) clearInterval(ticker)
  ticker = undefined
  run.actions.finish(Date.now())
  const record = recordOf(run.getState())
  history.actions.add(record)
  saveWorkout = record.durationMs >= MIN_SAVED_WORKOUT_MS
  hush()
  buzz('success')
  announce('done', `Run complete. ${spokenDuration(record.durationMs)}.`)
  endWorkout().catch(error => console.warn(`end workout: ${messageOf(error)}`))
  sendRun(record).catch(error => console.warn(`send run: ${messageOf(error)}`))
  readTodayHeartRate()
  return record.id
}

// Speak each new step of the plan, the first one included.
run.whenever(
  state =>
    state.status === 'running'
      ? intervalAt(planOrFree(state.planId), elapsedOf(state), state.track, state.marks).index
      : -1,
  index => {
    if (index < 0) return
    const plan = planOrFree(run.getState().planId)
    const step = plan.steps[index]
    const cue =
      plan.steps.length === 0 || (step && step.kind === 'run') ? 'start' : step ? 'stop' : 'done'
    if (index > 0) buzz(step && step.kind === 'run' ? 'start' : 'stop')
    announce(cue, stepAnnouncement(plan, index))
  },
)

// Speak each lap as it completes: every kilometer, and at the Lap button.
run.whenever(
  state =>
    state.status === 'running' ? splitLaps(state.track, LAP_METERS, state.marks).length : 0,
  (count, previous) => {
    if (count <= previous) return
    const state = run.getState()
    const laps = splitLaps(state.track, LAP_METERS, state.marks)
    buzz('click')
    announce('countdown', lapAnnouncement(laps[laps.length - 1]))
  },
)
