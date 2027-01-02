import { defineWidgets } from '@wearjs/plugin-widgets'

// The widgets of the probe: a value with a place to open, and a countdown.
export const widgets = defineWidgets({
  cups: {
    name: 'Probe cups',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
    tile: true,
    open: { route: 'opened', params: { tag: 'widget' } },
  },
  timer: {
    name: 'Probe timer',
    template: 'countdown',
    values: { endsAt: 0 },
    show: { endsAt: 'endsAt', done: 'Finished', label: 'Timer' },
    tile: true,
  },
})
