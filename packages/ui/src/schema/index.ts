/**
 * Schema tooling entry point (`@wearjs/ui/schema`): the specs, the payload
 * validator and the reference generator. Deliberately NOT re-exported from the
 * main barrel, so none of it ships inside watch app bundles.
 */
export * from './specs'
export { ICONS, ICON_NAMES } from './icons'
export type { IconMapping } from './icons'
export { IMAGE_SRC_PATTERN } from './image'
export { validatePayload } from './validate'
export { STACK_REFUSES, containmentProblems } from './layout'
export type { ContainmentProblem } from './layout'
export { renderReference } from './reference'
