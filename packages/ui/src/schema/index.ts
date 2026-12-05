/**
 * Schema tooling entry point (`@wearjs/ui/schema`): the specs, the payload
 * validator and the reference generator. Deliberately NOT re-exported from the
 * main barrel, so none of it ships inside watch app bundles.
 */
export * from './specs'
export { ICONS, ICON_NAMES } from './icons'
export type { IconMapping } from './icons'
export { IMAGE_SRC_PATTERN } from './image'
export { PICKER_MAX_OPTIONS, PICKER_MAX_VALUES, validatePayload } from './validate'
export {
  PICKER_GROUP_HOLDS,
  PICKER_GROUP_MAX_NODES,
  ROW_HOLDS,
  ROW_MAX_LABELLED_BUTTONS,
  ROW_MAX_NODES,
  STACK_IN_ROW_HOLDS,
  STACK_REFUSES,
  containmentProblems,
  isGlyphButton,
} from './layout'
export type { ContainmentProblem } from './layout'
export { platformNote, renderReference } from './reference'
