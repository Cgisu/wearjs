/**
 * Compile-time checks of `defineWidgets`: the declared values give `publish`
 * its type, and `show` may name only values of the right type.
 */
import { defineWidgets, type WidgetDeclaration } from './index'

const widgets = defineWidgets({
  water: {
    name: 'Water',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
    tile: true,
    open: { route: 'home' },
  },
  steps: {
    name: 'Steps',
    template: 'value',
    values: { steps: '0' },
    show: { text: '{steps}', unit: 'steps', icon: 'walk' },
  },
  tea: {
    name: 'Tea',
    template: 'countdown',
    values: { endsAt: 0, kind: 'Green' },
    show: { endsAt: 'endsAt', done: 'Ready', label: '{kind}' },
  },
})

// Values are numbers and texts, not the literals of the declaration.
void widgets.water.publish({ cups: 4, goal: 8 })
void widgets.steps.publish({ steps: '6,240' })
void widgets.tea.publish({ endsAt: Date.now() + 180_000, kind: 'Black' })
void widgets.water.clear()

// @ts-expect-error: a declared value is missing
void widgets.water.publish({ cups: 4 })
// @ts-expect-error: a number is declared
void widgets.water.publish({ cups: '4', goal: 8 })
// @ts-expect-error: not a declared value
void widgets.water.publish({ cups: 4, goal: 8, glasses: 1 })
// @ts-expect-error: not a declared widget
void widgets.coffee

defineWidgets({
  a: {
    name: 'A',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    // @ts-expect-error: no value has this name
    show: { value: 'glasses', max: 'goal', text: '{cups}' },
  },
})
defineWidgets({
  b: {
    name: 'B',
    template: 'progress',
    values: { cups: '0', goal: 8 },
    // @ts-expect-error: the value is a text
    show: { value: 'cups', max: 'goal', text: '{cups}' },
  },
})
defineWidgets({
  c: {
    name: 'C',
    template: 'value',
    values: { n: 1 },
    // @ts-expect-error: not an icon a widget can show
    show: { text: '{n}', icon: 'settings' },
  },
})

/** A declaration held in a variable of the general type. */
export const declaration: WidgetDeclaration = {
  name: 'Water',
  template: 'progress',
  values: { cups: 0, goal: 8 },
  show: { value: 'cups', max: 'goal', text: '{cups}' },
}
