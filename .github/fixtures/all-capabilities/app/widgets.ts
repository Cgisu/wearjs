import { defineWidgets } from '@wearjs/plugin-widgets'

// Every template, with and without an icon, a tile and a route, and a name
// with the characters that each project format escapes.
export const widgets = defineWidgets({
  water: {
    name: 'Water',
    description: 'Cups today',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
    tile: true,
    open: { route: 'home' },
  },
  steps: {
    name: 'Tom & "Jerry\'s" <$teps>',
    template: 'value',
    values: { steps: '0' },
    show: { text: '{steps}', unit: 'steps', label: 'Today' },
    tile: true,
    tint: '#FFB340',
    sensitive: true,
    open: { route: 'day', params: { offset: -1, note: '"$a"\\' } },
  },
  tea: {
    name: 'Tea',
    template: 'countdown',
    values: { endsAt: 0, kind: 'Green' },
    show: { endsAt: 'endsAt', done: 'Ready', label: '{kind}', icon: 'timer' },
    tile: true,
  },
  pace: {
    name: 'Pace',
    template: 'value',
    values: { pace: '–' },
    show: { text: '{pace}', icon: 'run' },
  },
})
