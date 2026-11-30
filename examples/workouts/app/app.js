import {
  defineApp,
  WScreen,
  WMetric,
  WProgressRing,
  WToggle,
  WList,
  WText,
  WButton,
} from '@wearjs/ui'
import { Haptics } from '@wearjs/plugin-haptics'
import './theme'
import { GOAL, WORKOUTS } from './workouts'
import { log, restore } from './store'

// A missing haptic (the capability is off, or the watch cannot vibrate)
// must not break finishing a workout.
const celebrate = () => Haptics.play({ type: 'success' }).catch(() => undefined)

const app = defineApp({
  state: { details: true },
  screens: {
    home: {
      render: ({ state, set, navigate }) =>
        WScreen({
          title: 'Workouts',
          body: [
            WMetric({ label: 'Done', value: log.computed.count, unit: 'workouts' }),
            WProgressRing({ value: log.computed.count / GOAL, label: 'Goal', color: 'positive' }),
            WToggle({
              label: 'Show details',
              value: state.details,
              onChange: details => set({ details }),
            }),
            WList({
              items: WORKOUTS.map(w => (state.details ? w : { id: w.id, label: w.label })),
              onSelect: id => navigate('detail', { workout: id }),
            }),
          ],
        }),
      onEnter: () => restore(),
    },
    detail: ({ params, back }) => {
      const workout = WORKOUTS.find(w => w.id === params.workout)
      if (!workout) {
        return WScreen({
          title: 'Workout',
          body: [WText('Unknown workout', { color: 'critical' })],
        })
      }
      const times = log.select(state => state.done.filter(id => id === workout.id).length)
      return WScreen({
        title: workout.label,
        body: [
          WText(workout.detail, { role: 'caption', color: 'muted' }),
          WMetric({ label: 'Done', value: times, unit: times === 1 ? 'time' : 'times' }),
          WButton({
            label: 'Finish',
            role: 'primary',
            onTap: () => {
              log.actions.finish(workout.id)
              celebrate()
              back()
            },
          }),
        ],
      })
    },
  },
})

app.start()
