import { getPlatform } from '@wearjs/core'
import {
  defineApp,
  WButton,
  WCard,
  WChip,
  WList,
  WMetric,
  WProgressRing,
  WRow,
  WScreen,
  WSectionHeader,
  WSlider,
  WStepper,
  WText,
  WToggle,
  type AuthoredBodyNode,
  type GlanceColor,
  type IconName,
  type ListItem,
} from '@wearjs/ui'
import { MAX_RATE, MIN_RATE } from '@wearjs/plugin-speech'
import { ACCENTS } from './theme'
import {
  OFFERED_PLANS,
  planById,
  planCaption,
  planOrFree,
  stepCaption,
  describePlan,
  STEP_LABELS,
  type IntervalPosition,
  type PlanId,
} from './plans'
import {
  account,
  findRun,
  history,
  KEEP_RUNS,
  loadSaved,
  pulse,
  run,
  settings,
  WEEK_GOAL_METERS,
} from './stores'
import {
  formatCount,
  formatCountdown,
  formatDuration,
  formatKm,
  formatLapPace,
  formatMeters,
  formatPace,
  formatPercent,
  formatStart,
  formatStep,
  formatWeekGoal,
} from './format'
import { weekProgress } from './run-math'
import { BREATH_PATTERNS, breathRateText, patternOf, PHASE_LABELS } from './breath'
import { finishRun, initCoach, lap, readTodayHeartRate, startRun } from './coach'
import { beginBreathing, breathe, initBreathe, stopBreathing } from './breathe'
import { checkVoice } from './voice'
import { APP_LABEL, HAS_ACCOUNTS } from './build'
import {
  checkMethods,
  platformLabel,
  recheckAccount,
  restoreAccount,
  signIn,
  signOut,
  webLabel,
} from './account'

/** Each screen and its parameters: `navigate` is checked against this map. */
interface Routes {
  home: undefined
  plan: { planId: PlanId }
  run: { planId: PlanId }
  summary: { runId: string }
  breathe: undefined
  history: undefined
  settings: undefined
  privacy: undefined
  account: undefined
  signIn: undefined
}

/** Everything lives in the wearx stores; the app's own state stays empty. */
type AppState = Record<string, never>

const caption = (value: string, color: GlanceColor = 'muted', key?: string) =>
  WText(value, key === undefined ? { role: 'caption', color } : { role: 'caption', color, key })

/** Notes about a missing feature, keyed so the nodes below them keep their handlers. */
const notes = (texts: string[]): AuthoredBodyNode[] =>
  texts.map((text, index) => caption(text, 'warning', `note-${index}`))

const PLAN_ICONS: Record<PlanId, IconName> = { easy: 'play', intervals: 'star', free: 'run' }

const HEART_RATE_NOTES = {
  unknown: '',
  reading: '',
  notAsked: 'Heart rate shows after your first run.',
  denied: 'Heart rate is not allowed.',
  off: 'Health is off in this build.',
}

const NO_VOICE = 'This watch cannot speak; cues use sound and vibration.'

const SYNC_TEXT = {
  local: 'Kept on this watch.',
  sending: 'Sending to your account…',
  sent: 'Sent to your account.',
  failed: 'Not sent: the server could not be reached.',
}

/** What the app keeps and sends, for the Privacy screen. It says what stores.ts, coach.ts and account.ts do. */
const privacyTexts = (): string[] => {
  const texts = [
    `Tempo keeps your last ${KEEP_RUNS} runs and your settings on this watch.`,
    'The run history keeps no heart rate.',
  ]
  if (getPlatform() === 'watchos') {
    texts.push('Runs of a minute or more are saved to Health with their heart rate.')
  }
  texts.push(
    HAS_ACCOUNTS
      ? 'With an account, your session is kept in secure storage, and your sign-in and each finished run are sent to its server. Without one, nothing is sent.'
      : 'Tempo sends no data to a server.',
  )
  return texts
}

/** The clock in the step ring: time or distance left, or the run's time once the plan is done. */
const stepClock = (interval: IntervalPosition, elapsedMs: number): string => {
  if (!interval.step) return formatDuration(elapsedMs)
  return interval.step.seconds !== undefined
    ? formatCountdown(interval.remainingMs)
    : formatMeters(interval.remainingMeters)
}

const app = defineApp<AppState, Routes>({
  state: {},
  // Back in front: a Sign in with Apple that was revoked meanwhile signs
  // out, and Today reads the latest heart rate again.
  onResume: () => {
    recheckAccount()
    readTodayHeartRate()
  },
  screens: {
    home: {
      render: ({ navigate }) => {
        const runs = history.select(state => state.runs)
        const week = weekProgress(runs, Date.now(), WEEK_GOAL_METERS)
        const heart = pulse.select(state => state)
        const minutes = settings.select(state => state.breathMinutes)
        const heartNote = heart.bpm > 0 ? '' : HEART_RATE_NOTES[heart.status]
        const train: ListItem[] = OFFERED_PLANS.map(plan => ({
          id: plan.id,
          label: plan.label,
          detail: describePlan(plan),
          icon: PLAN_ICONS[plan.id],
        }))
        train.push({ id: 'breathe', label: 'Breathe', detail: `${minutes} min`, icon: 'heart' })
        const body: AuthoredBodyNode[] = [
          WCard({
            key: 'week',
            body: [
              WProgressRing({
                value: week.fraction,
                label: formatPercent(week.fraction),
                color: 'accent',
              }),
              caption(formatWeekGoal(week.meters, WEEK_GOAL_METERS)),
            ],
          }),
          WMetric({
            key: 'heart',
            label: 'Heart rate',
            value: heart.bpm > 0 ? heart.bpm : '--',
            unit: 'bpm',
            color: 'critical',
            // A health reading: not shown on a dimmed screen that others can see.
            dimmed: 'placeholder',
          }),
        ]
        if (heartNote) body.push(caption(heartNote, 'muted', 'heart-note'))
        body.push(
          WSectionHeader('Train', { key: 'train' }),
          WList({
            key: 'train-list',
            items: train,
            onSelect: id => {
              const plan = planById(id)
              if (plan) navigate('plan', { planId: plan.id })
              if (id === 'breathe') navigate('breathe')
            },
          }),
          WSectionHeader('You', { key: 'you' }),
          WList({
            key: 'you-list',
            items: [
              { id: 'history', label: 'History', detail: formatCount(runs.length, 'run') },
              { id: 'settings', label: 'Settings' },
            ],
            onSelect: id => {
              if (id === 'history') navigate('history')
              if (id === 'settings') navigate('settings')
            },
          }),
        )
        return WScreen({ title: 'Tempo', body })
      },
      // Once, after the first render: the plugins' listeners, what an earlier
      // launch saved, the account, the voice, and the latest heart rate.
      onEnter: () => {
        initCoach()
        initBreathe()
        loadSaved().then(() => readTodayHeartRate())
        restoreAccount()
        checkVoice()
      },
    },

    plan: ({ params, navigate }) => {
      const plan = planOrFree(params.planId)
      const voice = settings.select(state => state.voice)
      const speechAvailable = settings.select(state => state.speechAvailable)
      const body: AuthoredBodyNode[] = [
        caption(planCaption(plan)),
        WList({
          key: 'steps',
          items: plan.steps.map((step, index) => ({
            id: String(index),
            label: STEP_LABELS[step.kind],
            detail: formatStep(step),
          })),
        }),
        WToggle({
          key: 'voice',
          label: 'Spoken cues',
          value: voice,
          onChange: value => settings.actions.update({ voice: value }),
        }),
      ]
      if (voice && !speechAvailable) body.push(caption(NO_VOICE, 'warning', 'voice-note'))
      body.push(
        WButton({
          key: 'start',
          label: 'Start',
          role: 'primary',
          icon: 'play',
          primaryAction: true,
          onTap: () => navigate('run', { planId: plan.id }),
        }),
        caption('Double Tap or the side button starts', 'muted', 'start-note'),
      )
      return WScreen({ title: plan.label, body })
    },

    run: {
      render: ({ params, back, navigate }) => {
        const plan = planOrFree(params.planId)
        const state = run.select(current => current)
        const endRun = () => {
          const runId = finishRun()
          // The run and its plan leave, the summary comes, in one render:
          // back from the summary leads home.
          back()
          back()
          if (runId) navigate('summary', { runId })
        }
        const step = run.computed.interval
        const pace = formatPace(run.computed.pace)
        const bpm = state.heartRate || '--'
        const clock = stepClock(step, run.computed.elapsedMs)
        return WScreen({
          title: 'Run',
          body: [
            WMetric({ label: 'Pace', value: pace, unit: '/km', color: 'accent' }),
            WMetric({ label: 'Heart rate', value: bpm, unit: 'bpm', color: 'critical' }),
            WProgressRing({ value: step.fraction, label: clock, color: 'accent' }),
            caption(stepCaption(plan, step.index), 'muted', 'step'),
            ...notes(state.notices),
            // Pace and heart rate are not in a row: a walking pace has a digit
            // more, and the row would change its form with every step.
            WRow({
              key: 'controls',
              body: [
                WButton({
                  key: 'lap',
                  label: 'Lap',
                  role: 'primary',
                  primaryAction: true,
                  onTap: lap,
                }),
                WButton({ key: 'end', label: 'End run', role: 'destructive', onTap: endRun }),
              ],
            }),
          ],
        })
      },
      onEnter: ({ params }) => startRun(params.planId),
      // The system back gesture also leaves the screen: the run is kept.
      onLeave: () => {
        finishRun()
      },
    },

    summary: {
      // A run id that is not in the history (an old link, a cleared history).
      canEnter: ({ params }) => (findRun(params.runId) ? true : { redirect: 'history' }),
      render: ({ params, back }) => {
        const record = history.select(state => state.runs.filter(r => r.id === params.runId)[0])
        if (!record) return WScreen({ title: 'Done', body: [caption('This run is gone.')] })
        const body: AuthoredBodyNode[] = [
          WRow({
            key: 'total',
            body: [
              WMetric({ label: 'Distance', value: formatKm(record.distance), unit: 'km' }),
              WMetric({ label: 'Time', value: formatDuration(record.durationMs) }),
            ],
          }),
        ]
        if (record.laps.length > 0) {
          body.push(
            WSectionHeader('Laps', { key: 'laps-header' }),
            WList({
              key: 'laps',
              items: record.laps.map(split => ({
                id: String(split.index),
                label: `Lap ${split.index}`,
                detail: formatLapPace(split),
              })),
            }),
          )
        }
        body.push(
          caption(SYNC_TEXT[record.sync], record.sync === 'failed' ? 'warning' : 'muted', 'sync'),
          WButton({ key: 'done', label: 'Done', role: 'primary', onTap: () => back() }),
        )
        return WScreen({ title: 'Done', body })
      },
    },

    breathe: {
      render: () => {
        const state = breathe.select(current => current)
        const chosen = settings.select(current => current.breathPattern)
        const minutes = settings.select(current => current.breathMinutes)
        const running = state.status === 'running'
        const pattern = patternOf(running ? state.patternId : chosen)
        const position = running ? breathe.computed.position : { phase: 'in' as const, ring: 0 }
        const body: AuthoredBodyNode[] = [
          WProgressRing({
            key: 'breath',
            value: position.ring,
            label: PHASE_LABELS[position.phase],
            color: 'accent',
          }),
          caption(breathRateText(pattern), 'muted', 'rate'),
          ...notes(state.notices),
          WStepper({
            key: 'minutes',
            label: 'Minutes',
            value: minutes,
            min: 1,
            max: 10,
            unit: 'min',
            onChange: breathMinutes => settings.actions.update({ breathMinutes }),
          }),
        ]
        BREATH_PATTERNS.forEach(option =>
          body.push(
            WChip({
              key: `pattern-${option.id}`,
              label: option.label,
              selected: chosen === option.id,
              onTap: () => settings.actions.update({ breathPattern: option.id }),
            }),
          ),
        )
        body.push(
          running
            ? WButton({ key: 'begin', label: 'End', primaryAction: true, onTap: stopBreathing })
            : WButton({
                key: 'begin',
                label: 'Begin',
                role: 'primary',
                primaryAction: true,
                onTap: beginBreathing,
              }),
        )
        return WScreen({ title: 'Breathe', body })
      },
      // Back during an exercise ends it.
      onLeave: () => stopBreathing(),
    },

    history: ({ navigate }) => {
      const runs = history.select(state => state.runs)
      return WScreen({
        title: 'History',
        body:
          runs.length === 0
            ? [caption('No runs yet.')]
            : [
                WList({
                  key: 'runs',
                  items: runs.map(record => ({
                    id: record.id,
                    label: formatStart(record.startedAt),
                    detail: `${formatKm(record.distance)} km · ${formatDuration(record.durationMs)}`,
                  })),
                  onSelect: runId => navigate('summary', { runId }),
                }),
              ],
      })
    },

    settings: ({ navigate }) => {
      const state = settings.select(current => current)
      const signedIn = account.computed.signedIn
      const body: AuthoredBodyNode[] = [WSectionHeader('Accent', { key: 'accent' })]
      ACCENTS.forEach(accent =>
        body.push(
          WChip({
            key: `accent-${accent.id}`,
            label: accent.label,
            selected: state.accent === accent.id,
            onTap: () => settings.actions.update({ accent: accent.id }),
          }),
        ),
      )
      body.push(
        WToggle({
          key: 'voice',
          label: 'Spoken cues',
          value: state.voice,
          onChange: voice => settings.actions.update({ voice }),
        }),
      )
      if (state.voice && !state.speechAvailable) {
        body.push(caption(NO_VOICE, 'warning', 'voice-note'))
      }
      body.push(
        WToggle({
          key: 'haptics',
          label: 'Haptics',
          value: state.haptics,
          onChange: haptics => settings.actions.update({ haptics }),
        }),
      )
      if (!state.hapticsAvailable) {
        body.push(caption('Haptics are off in this build.', 'warning', 'haptics-note'))
      }
      body.push(
        WSlider({
          key: 'voice-speed',
          label: 'Voice speed',
          value: state.voiceRate,
          min: MIN_RATE,
          max: MAX_RATE,
          step: 0.25,
          color: 'accent',
          onChange: voiceRate => settings.actions.update({ voiceRate }),
        }),
      )
      if (HAS_ACCOUNTS) {
        body.push(
          WSectionHeader('Account', { key: 'account-header' }),
          WList({
            key: 'account',
            items: [
              signedIn
                ? { id: 'account', label: 'Account', detail: 'Signed in' }
                : { id: 'account', label: 'Sign in', detail: 'Guest' },
            ],
            onSelect: () => navigate('account'),
          }),
        )
      }
      body.push(
        WSectionHeader('About', { key: 'about-header' }),
        WList({
          key: 'about',
          items: [{ id: 'privacy', label: 'Privacy' }],
          onSelect: () => navigate('privacy'),
        }),
        caption(APP_LABEL, 'muted', 'footer'),
      )
      return WScreen({ title: 'Settings', body })
    },

    privacy: () =>
      WScreen({
        title: 'Privacy',
        body: privacyTexts().map((text, index) => WText(text, { key: `privacy-${index}` })),
      }),

    account: {
      // Guests have no account to show: they are sent to the sign-in screen.
      canEnter: () =>
        HAS_ACCOUNTS && (account.getState().status === 'signedIn' ? true : { redirect: 'signIn' }),
      render: ({ back }) => {
        const state = account.select(current => current)
        const by = { apple: 'Apple', google: 'Google', web: 'web sign-in', '': '' }[state.provider]
        return WScreen({
          title: 'Account',
          body: [
            WMetric({ label: 'Signed in', value: by || 'Yes' }),
            caption('Finished runs are sent to your account.'),
            WButton({
              label: 'Sign out',
              role: 'destructive',
              onTap: () => {
                signOut()
                back()
              },
            }),
          ],
        })
      },
    },

    signIn: {
      canEnter: () => HAS_ACCOUNTS,
      render: ({ back }) => {
        const state = account.select(current => current)
        if (state.status === 'signedIn') {
          return WScreen({
            title: 'Signed in',
            body: [
              WText('Finished runs now go to your account.'),
              WButton({ label: 'Done', role: 'primary', onTap: () => back() }),
            ],
          })
        }
        const body: AuthoredBodyNode[] = [
          caption('An account keeps your runs on your server. Everything works without one.'),
        ]
        if (state.methods.platform) {
          body.push(
            WButton({ label: platformLabel(), icon: 'person', onTap: () => signIn('platform') }),
          )
        }
        if (state.methods.web) {
          body.push(WButton({ label: webLabel(), icon: 'phone', onTap: () => signIn('web') }))
        }
        if (state.busy) body.push(caption('Signing in…'))
        if (state.error) body.push(caption(state.error, 'critical'))
        body.push(WButton({ label: 'Continue as guest', onTap: () => back() }))
        return WScreen({ title: 'Sign in', body })
      },
      onEnter: () => {
        checkMethods()
      },
    },
  },
})

app.start()
