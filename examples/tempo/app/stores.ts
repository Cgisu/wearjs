// The app's state in wearx stores: the run in progress, the finished runs,
// the latest heart rate, the settings, and the account. Screens read them;
// coach.ts, breathe.ts and account.ts write them.
import { createStore } from '@wearjs/wearx'
import { Storage } from '@wearjs/plugin-storage'
import { intervalAt, planOrFree, type PlanId } from './plans'
import {
  addTrackPoint,
  distanceFromSteps,
  paceSecondsPerKm,
  splitLaps,
  trackDistance,
  type Lap,
  type TrackPoint,
} from './run-math'
import { ACCENTS, applyAccent, type AccentId } from './theme'
import { BREATH_PATTERNS, type BreathPatternId } from './breath'
import { messageOf } from './errors'

/** A lap every kilometer; the Lap button adds laps of its own. */
export const LAP_METERS = 1000

/**
 * Distance is estimated from the step count at this length of a step,
 * because the health plugin streams heart rate, steps and energy, not
 * distance.
 */
export const STRIDE_METERS = 1

/** The week goal on Today. */
export const WEEK_GOAL_METERS = 5000

/* The run in progress --------------------------------------------------- */

export type WorkoutStatus = 'off' | 'starting' | 'on' | 'unavailable'

export interface RunState {
  status: 'idle' | 'running' | 'finished'
  runId: string
  planId: PlanId
  /** Epoch milliseconds. */
  startedAt: number
  /** Epoch milliseconds of the last tick. */
  now: number
  track: TrackPoint[]
  /** When the Lap button was pressed, in milliseconds since the start. */
  marks: number[]
  /** The latest one, for the run screen; the history does not keep it. */
  heartRate: number
  workout: WorkoutStatus
  /** Things the runner should know: a permission that was refused, a missing sensor. */
  notices: string[]
}

const idleRun: RunState = {
  status: 'idle',
  runId: '',
  planId: 'free',
  startedAt: 0,
  now: 0,
  track: [],
  marks: [],
  heartRate: 0,
  workout: 'off',
  notices: [],
}

export const elapsedOf = (state: RunState): number =>
  state.status === 'idle' ? 0 : Math.max(0, state.now - state.startedAt)

export const run = createStore({
  name: 'run',
  state: idleRun,
  computed: {
    elapsedMs: (state: RunState) => elapsedOf(state),
    distance: (state: RunState) => trackDistance(state.track),
    pace: (state: RunState) => paceSecondsPerKm(trackDistance(state.track), elapsedOf(state)),
    laps: (state: RunState) => splitLaps(state.track, LAP_METERS, state.marks),
    interval: (state: RunState) =>
      intervalAt(planOrFree(state.planId), elapsedOf(state), state.track, state.marks),
  },
  actions: {
    start(set, start: Pick<RunState, 'runId' | 'planId' | 'startedAt'>) {
      set({ ...idleRun, ...start, status: 'running', now: start.startedAt, workout: 'starting' })
    },
    tick(set, now: number) {
      set({ now })
    },
    /** A cumulative step count from the watch, measured at `timestamp`. */
    steps(set, steps: number, timestamp: number) {
      set(state => ({
        track: addTrackPoint(state.track, {
          t: Math.max(0, timestamp - state.startedAt),
          d: distanceFromSteps(steps, STRIDE_METERS),
        }),
      }))
    },
    heartRate(set, bpm: number) {
      set({ heartRate: bpm })
    },
    /** The Lap button, at epoch milliseconds `now`. */
    lap(set, now: number) {
      set(state => ({ now, marks: state.marks.concat([Math.max(0, now - state.startedAt)]) }))
    },
    workout(set, workout: WorkoutStatus) {
      set({ workout })
    },
    notice(set, text: string) {
      set(state =>
        state.notices.indexOf(text) >= 0 ? {} : { notices: state.notices.concat([text]) },
      )
    },
    finish(set, now: number) {
      set({ status: 'finished', now })
    },
  },
})

/* Finished runs ----------------------------------------------------------- */

export interface RunRecord {
  id: string
  planId: PlanId
  startedAt: number
  durationMs: number
  distance: number
  laps: Lap[]
  /** Where the run went: kept on the watch, sent to the account, or not sent. */
  sync: 'local' | 'sending' | 'sent' | 'failed'
}

/** How many runs the history keeps. */
export const KEEP_RUNS = 20

export const history = createStore({
  name: 'history',
  state: { runs: [] as RunRecord[] },
  computed: {
    count: (state: { runs: RunRecord[] }) => state.runs.length,
  },
  actions: {
    add(set, record: RunRecord) {
      set(state => ({ runs: [record].concat(state.runs).slice(0, KEEP_RUNS) }))
    },
    replace(set, runs: RunRecord[]) {
      set({ runs })
    },
    markSync(set, id: string, sync: RunRecord['sync']) {
      set(state => ({
        runs: state.runs.map(record => (record.id === id ? { ...record, sync } : record)),
      }))
    },
  },
})

export const findRun = (id: string): RunRecord | undefined =>
  history.getState().runs.filter(record => record.id === id)[0]

/** The record of the run in progress, as it stands now. */
export function recordOf(state: RunState): RunRecord {
  return {
    id: state.runId,
    planId: state.planId,
    startedAt: state.startedAt,
    durationMs: elapsedOf(state),
    distance: trackDistance(state.track),
    laps: splitLaps(state.track, LAP_METERS, state.marks),
    sync: 'local',
  }
}

/* The latest heart rate, for Today ----------------------------------------- */

export interface PulseState {
  /** Beats per minute; 0 while there is none. */
  bpm: number
  /** Why there is none: still asking, never allowed, or health off in this build. */
  status: 'unknown' | 'reading' | 'notAsked' | 'denied' | 'off'
}

export const pulse = createStore({
  name: 'pulse',
  state: { bpm: 0, status: 'unknown' } as PulseState,
  actions: {
    update(set, partial: Partial<PulseState>) {
      set(partial)
    },
  },
})

/* Settings ---------------------------------------------------------------- */

export interface SettingsState {
  voice: boolean
  haptics: boolean
  /** The rate of the spoken cues, from 0.5 to 2. */
  voiceRate: number
  accent: AccentId
  breathPattern: BreathPatternId
  breathMinutes: number
  /** What the watch answered to `Speech.getAvailability()`; not saved. */
  speechAvailable: boolean
  soundAvailable: boolean
  /** False once a vibration failed because haptics are off in this build; not saved. */
  hapticsAvailable: boolean
}

export const settings = createStore({
  name: 'settings',
  state: {
    voice: true,
    haptics: true,
    voiceRate: 1,
    accent: 'lime',
    breathPattern: 'calm',
    breathMinutes: 3,
    speechAvailable: true,
    soundAvailable: true,
    hapticsAvailable: true,
  } as SettingsState,
  computed: {
    speaks: (state: SettingsState) => state.voice && state.speechAvailable,
  },
  actions: {
    update(set, partial: Partial<SettingsState>) {
      set(partial)
    },
  },
})

// The accent follows the setting, also the one loaded from storage.
settings.whenever(
  state => state.accent,
  accent => applyAccent(accent),
)

/* The account ------------------------------------------------------------- */

export interface AccountState {
  status: 'unknown' | 'guest' | 'signedIn'
  /** Shown on the watch; the session itself stays in secure storage. */
  name: string
  provider: '' | 'apple' | 'google' | 'web'
  /** What `SignIn.getAvailability()` answered. */
  methods: { platform: boolean; web: boolean }
  busy: boolean
  error: string
}

export const account = createStore({
  name: 'account',
  state: {
    status: 'unknown',
    name: '',
    provider: '',
    methods: { platform: false, web: false },
    busy: false,
    error: '',
  } as AccountState,
  computed: {
    signedIn: (state: AccountState) => state.status === 'signedIn',
  },
  actions: {
    update(set, partial: Partial<AccountState>) {
      set(partial)
    },
  },
})

/* Saving between launches ------------------------------------------------- */

const HISTORY_KEY = 'tempo.history'
const SETTINGS_KEY = 'tempo.settings'

const save = (key: string, value: string): void => {
  Storage.set({ key, value }).catch(error => console.warn(`saving ${key}: ${messageOf(error)}`))
}

history.whenever(
  state => state.runs,
  runs => save(HISTORY_KEY, JSON.stringify(runs)),
)

/** The settings that are kept between launches. */
export const savedSettings = (state: SettingsState): string =>
  JSON.stringify({
    voice: state.voice,
    haptics: state.haptics,
    voiceRate: state.voiceRate,
    accent: state.accent,
    breathPattern: state.breathPattern,
    breathMinutes: state.breathMinutes,
  })

settings.whenever(savedSettings, saved => save(SETTINGS_KEY, saved))

const oneOf = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
  allowed.indexOf(value as T) >= 0 ? (value as T) : fallback

const inRange = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && value >= min && value <= max ? value : fallback

/** Settings read back from storage; a value that is missing or out of range keeps its default. */
export function parseSettings(values: Record<string, unknown>): Partial<SettingsState> {
  return {
    voice: values.voice !== false,
    haptics: values.haptics !== false,
    voiceRate: inRange(values.voiceRate, 0.5, 2, 1),
    accent: oneOf(
      values.accent,
      ACCENTS.map(accent => accent.id),
      'lime',
    ),
    breathPattern: oneOf(
      values.breathPattern,
      BREATH_PATTERNS.map(pattern => pattern.id),
      'calm',
    ),
    breathMinutes: inRange(values.breathMinutes, 1, 10, 3),
  }
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && isFinite(value) && value >= 0

const isLap = (value: unknown): value is Lap => {
  const lap = value as Lap | null
  return !!lap && isCount(lap.index) && isCount(lap.durationMs) && isCount(lap.meters)
}

const SYNC_STATES: RunRecord['sync'][] = ['local', 'sending', 'sent', 'failed']

/**
 * Runs read back from storage, field by field: a field this version does not
 * keep is left out (an earlier build saved the average heart rate), and an entry that
 * is not a run is dropped without the ones around it.
 */
export function parseRuns(values: unknown[]): RunRecord[] {
  const runs: RunRecord[] = []
  values.forEach(value => {
    const saved = value as RunRecord | null
    if (!saved || typeof saved.id !== 'string' || !saved.id) return
    if (!isCount(saved.startedAt) || !isCount(saved.durationMs) || !isCount(saved.distance)) return
    runs.push({
      id: saved.id,
      planId: planOrFree(saved.planId).id,
      startedAt: saved.startedAt,
      durationMs: saved.durationMs,
      distance: saved.distance,
      laps: (Array.isArray(saved.laps) ? saved.laps : []).filter(isLap),
      sync: oneOf(saved.sync, SYNC_STATES, 'local'),
    })
  })
  return runs.slice(0, KEEP_RUNS)
}

let loaded = false

/** Load what an earlier launch saved, once. A value that does not parse is ignored. */
export async function loadSaved(): Promise<void> {
  if (loaded) return
  loaded = true
  try {
    const [saved, savedSettingsText] = await Promise.all([
      Storage.get({ key: HISTORY_KEY }),
      Storage.get({ key: SETTINGS_KEY }),
    ])
    const runs = saved?.value ? JSON.parse(saved.value) : undefined
    // Replacing the runs saves them, so what was left out is gone from storage as well.
    if (Array.isArray(runs)) history.actions.replace(parseRuns(runs))
    const values = savedSettingsText?.value ? JSON.parse(savedSettingsText.value) : undefined
    if (values && typeof values === 'object') settings.actions.update(parseSettings(values))
  } catch (error) {
    console.warn(`loading saved runs: ${messageOf(error)}`)
  }
}
