// The app's state in wearx stores: the run in progress, the finished runs,
// the settings, and the account. Screens read them; coach.ts and account.ts
// write them.
import { createStore } from '@wearjs/wearx'
import { Storage } from '@wearjs/plugin-storage'
import { intervalAt, planOrFree, type PlanId } from './plans'
import {
  addTrackPoint,
  average,
  distanceFromSteps,
  paceSecondsPerKm,
  splitLaps,
  trackDistance,
  type Lap,
  type TrackPoint,
} from './run-math'
import { messageOf } from './errors'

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
  strideMeters: number
  lapMeters: number
  track: TrackPoint[]
  heartRate: number
  heartRateSum: number
  heartRateCount: number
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
  strideMeters: 1,
  lapMeters: 1000,
  track: [],
  heartRate: 0,
  heartRateSum: 0,
  heartRateCount: 0,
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
    laps: (state: RunState) => splitLaps(state.track, state.lapMeters),
    interval: (state: RunState) => intervalAt(planOrFree(state.planId), elapsedOf(state)),
  },
  actions: {
    start(
      set,
      start: Pick<RunState, 'runId' | 'planId' | 'startedAt' | 'strideMeters' | 'lapMeters'>,
    ) {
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
          d: distanceFromSteps(steps, state.strideMeters),
        }),
      }))
    },
    heartRate(set, bpm: number) {
      set(state => ({
        heartRate: bpm,
        heartRateSum: state.heartRateSum + bpm,
        heartRateCount: state.heartRateCount + 1,
      }))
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
  lapMeters: number
  averageHeartRate?: number
  /** Where the run went: kept on the watch, sent to the account, or not sent. */
  sync: 'local' | 'sending' | 'sent' | 'failed'
}

const KEEP_RUNS = 20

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
  const averageHeartRate = average(state.heartRateSum, state.heartRateCount)
  return {
    id: state.runId,
    planId: state.planId,
    startedAt: state.startedAt,
    durationMs: elapsedOf(state),
    distance: trackDistance(state.track),
    laps: splitLaps(state.track, state.lapMeters),
    lapMeters: state.lapMeters,
    averageHeartRate: averageHeartRate === undefined ? undefined : Math.round(averageHeartRate),
    sync: 'local',
  }
}

/* Settings ---------------------------------------------------------------- */

export interface SettingsState {
  voice: boolean
  strideCm: number
  lapMeters: number
  /** What the watch answered to `Speech.getAvailability()`; not saved. */
  speechAvailable: boolean
  soundAvailable: boolean
}

export const LAP_LENGTHS = [400, 1000]

export const settings = createStore({
  name: 'settings',
  state: {
    voice: true,
    strideCm: 100,
    lapMeters: 1000,
    speechAvailable: true,
    soundAvailable: true,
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

const HISTORY_KEY = 'runCoach.history'
const SETTINGS_KEY = 'runCoach.settings'

const save = (key: string, value: string): void => {
  Storage.set({ key, value }).catch(error => console.warn(`saving ${key}: ${messageOf(error)}`))
}

history.whenever(
  state => state.runs,
  runs => save(HISTORY_KEY, JSON.stringify(runs)),
)

settings.whenever(
  state =>
    JSON.stringify({ voice: state.voice, strideCm: state.strideCm, lapMeters: state.lapMeters }),
  saved => save(SETTINGS_KEY, saved),
)

let loaded = false

/** Load what an earlier launch saved, once. A value that does not parse is ignored. */
export async function loadSaved(): Promise<void> {
  if (loaded) return
  loaded = true
  try {
    const [saved, savedSettings] = await Promise.all([
      Storage.get({ key: HISTORY_KEY }),
      Storage.get({ key: SETTINGS_KEY }),
    ])
    const runs = saved?.value ? JSON.parse(saved.value) : undefined
    if (Array.isArray(runs)) history.actions.replace(runs)
    const values = savedSettings?.value ? JSON.parse(savedSettings.value) : undefined
    if (values && typeof values === 'object') {
      settings.actions.update({
        voice: values.voice !== false,
        strideCm: typeof values.strideCm === 'number' ? values.strideCm : 100,
        lapMeters: LAP_LENGTHS.indexOf(values.lapMeters) >= 0 ? values.lapMeters : 1000,
      })
    }
  } catch (error) {
    console.warn(`loading saved runs: ${messageOf(error)}`)
  }
}
