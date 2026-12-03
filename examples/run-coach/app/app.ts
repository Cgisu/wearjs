import {
  defineApp,
  WButton,
  WChip,
  WList,
  WMetric,
  WProgressRing,
  WScreen,
  WSectionHeader,
  WStepper,
  WText,
  WToggle,
  type AuthoredBodyNode,
} from '@wearjs/ui'
import './theme'
import { describePlan, planById, planOrFree, PLANS, STEP_LABELS, type PlanId } from './plans'
import { account, findRun, history, LAP_LENGTHS, loadSaved, run, settings } from './stores'
import { formatDuration, formatKm, formatLapLength, formatPace, formatStart } from './format'
import { paceSecondsPerKm } from './run-math'
import { finishRun, initCoach, startRun } from './coach'
import { checkVoice } from './voice'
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
  history: undefined
  settings: undefined
  account: undefined
  signIn: undefined
}

/** Everything lives in the wearx stores; the app's own state stays empty. */
type AppState = Record<string, never>

const caption = (value: string, color: 'muted' | 'warning' | 'critical' | 'positive' = 'muted') =>
  WText(value, { role: 'caption', color })

const SYNC_TEXT = {
  local: 'Kept on this watch.',
  sending: 'Sending to your account…',
  sent: 'Sent to your account.',
  failed: 'Not sent: the server could not be reached.',
}

const app = defineApp<AppState, Routes>({
  state: {},
  // Back in front: a Sign in with Apple that was revoked meanwhile signs out.
  onResume: () => recheckAccount(),
  screens: {
    home: {
      render: ({ navigate }) => {
        const signedIn = account.computed.signedIn
        const name = account.select(state => state.name)
        return WScreen({
          title: 'Run Coach',
          body: [
            caption(signedIn ? `Signed in${name ? ` as ${name}` : ''}` : 'Guest'),
            WList({
              items: PLANS.map(plan => ({
                id: plan.id,
                label: plan.label,
                detail: describePlan(plan),
                icon: 'run' as const,
              })),
              onSelect: id => {
                const plan = planById(id)
                if (plan) navigate('plan', { planId: plan.id })
              },
            }),
            WSectionHeader('More'),
            WList({
              items: [
                {
                  id: 'history',
                  label: 'History',
                  detail: `${history.computed.count} runs`,
                  icon: 'list',
                },
                { id: 'settings', label: 'Settings', icon: 'settings' },
                { id: 'account', label: signedIn ? 'Account' : 'Sign in', icon: 'person' },
              ],
              onSelect: id => {
                if (id === 'history') navigate('history')
                if (id === 'settings') navigate('settings')
                if (id === 'account') navigate('account')
              },
            }),
          ],
        })
      },
      // Once, after the first render: what an earlier launch saved, the
      // account, the voice, and the health listeners.
      onEnter: () => {
        initCoach()
        loadSaved()
        restoreAccount()
        checkVoice()
      },
    },

    plan: ({ params, navigate }) => {
      const plan = planOrFree(params.planId)
      const steps: AuthoredBodyNode[] =
        plan.steps.length === 0
          ? [WText('Run as long as you like. Laps are announced as you go.')]
          : [
              WList({
                items: plan.steps.map((step, index) => ({
                  id: String(index),
                  label: STEP_LABELS[step.kind],
                  detail: formatDuration(step.seconds * 1000),
                })),
              }),
            ]
      return WScreen({
        title: plan.label,
        body: steps.concat([
          WButton({
            label: 'Start',
            role: 'primary',
            icon: 'play',
            primaryAction: true,
            onTap: () => navigate('run', { planId: plan.id }),
          }),
        ]),
      })
    },

    run: {
      render: ({ params, back, navigate }) => {
        const plan = planOrFree(params.planId)
        const state = run.select(current => current)
        const interval = run.computed.interval
        const body: AuthoredBodyNode[] = [
          WMetric({
            label: 'Time',
            value: formatDuration(run.computed.elapsedMs),
            color: 'accent',
          }),
        ]
        if (plan.steps.length > 0) {
          const label = interval.step ? STEP_LABELS[interval.step.kind] : 'Plan complete'
          body.push(
            WProgressRing({ value: interval.fraction, label, color: 'positive' }),
            caption(interval.step ? `${formatDuration(interval.remainingMs)} left` : 'Keep going'),
          )
        }
        body.push(
          WMetric({ label: 'Distance', value: formatKm(run.computed.distance), unit: 'km' }),
          WMetric({ label: 'Pace', value: formatPace(run.computed.pace), unit: '/km' }),
          WMetric({
            label: 'Heart rate',
            value: state.heartRate > 0 ? state.heartRate : '--',
            unit: 'bpm',
            color: 'critical',
          }),
        )
        state.notices.forEach(notice => body.push(caption(notice, 'warning')))
        body.push(
          WButton({
            label: 'End run',
            role: 'destructive',
            icon: 'stop',
            primaryAction: true,
            onTap: () => {
              const runId = finishRun()
              // The run and its plan leave, the summary comes, in one render:
              // back from the summary leads home.
              back()
              back()
              if (runId) navigate('summary', { runId })
            },
          }),
        )
        return WScreen({ title: plan.label, body })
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
        if (!record) return WScreen({ title: 'Run', body: [caption('This run is gone.')] })
        const pace = paceSecondsPerKm(record.distance, record.durationMs)
        const body: AuthoredBodyNode[] = [
          caption(`${planOrFree(record.planId).label} · ${formatStart(record.startedAt)}`),
          WMetric({ label: 'Time', value: formatDuration(record.durationMs), color: 'accent' }),
          WMetric({ label: 'Distance', value: formatKm(record.distance), unit: 'km' }),
          WMetric({ label: 'Pace', value: formatPace(pace), unit: '/km' }),
          WMetric({
            label: 'Heart rate',
            value: record.averageHeartRate ?? '--',
            unit: 'bpm avg',
            color: 'critical',
          }),
        ]
        if (record.laps.length > 0) {
          body.push(
            WSectionHeader(`Laps of ${formatLapLength(record.lapMeters)}`),
            WList({
              items: record.laps.map(lap => ({
                id: String(lap.index),
                label: `Lap ${lap.index}`,
                detail: formatDuration(lap.durationMs),
              })),
            }),
          )
        }
        body.push(
          caption(SYNC_TEXT[record.sync], record.sync === 'failed' ? 'warning' : 'muted'),
          WButton({ label: 'Done', role: 'primary', onTap: () => back() }),
        )
        return WScreen({ title: 'Run', body })
      },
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

    settings: () => {
      const state = settings.select(current => current)
      const body: AuthoredBodyNode[] = [
        WToggle({
          label: 'Spoken cues',
          value: state.voice,
          onChange: voice => settings.actions.update({ voice }),
        }),
      ]
      if (!state.speechAvailable) {
        body.push(caption('This watch cannot speak; cues use sound and vibration.', 'warning'))
      }
      body.push(
        WStepper({
          label: 'Stride',
          value: state.strideCm,
          min: 50,
          max: 200,
          step: 5,
          unit: 'cm',
          onChange: strideCm => settings.actions.update({ strideCm }),
        }),
        caption('Distance is estimated from your steps and stride.'),
        WSectionHeader('Lap length'),
      )
      LAP_LENGTHS.forEach(lapMeters =>
        body.push(
          WChip({
            label: formatLapLength(lapMeters),
            selected: state.lapMeters === lapMeters,
            onTap: () => settings.actions.update({ lapMeters }),
          }),
        ),
      )
      return WScreen({ title: 'Settings', body })
    },

    account: {
      // Guests have no account to show: they are sent to the sign-in screen.
      canEnter: () => (account.getState().status === 'signedIn' ? true : { redirect: 'signIn' }),
      render: ({ back }) => {
        const state = account.select(current => current)
        const by = { apple: 'Apple', google: 'Google', web: 'web sign-in', '': '' }[state.provider]
        return WScreen({
          title: 'Account',
          body: [
            WMetric({ label: 'Signed in', value: state.name || 'Yes' }),
            caption(by ? `With ${by}. Finished runs are sent to your account.` : ''),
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
      render: ({ back }) => {
        const state = account.select(current => current)
        if (state.status === 'signedIn') {
          return WScreen({
            title: 'Signed in',
            body: [
              WText(state.name ? `Welcome, ${state.name}.` : 'Welcome.'),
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
