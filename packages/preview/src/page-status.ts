import type { PageTarget } from './page-model'
import { runStatus } from './page-run'
import type { TargetRun } from './page-run'

/*
 * What the page's bar says about the app on show, and the sentence under the
 * watch: which app this is, the one on a watch or the copy in this page.
 */

export type StatusKind = 'info' | 'ok' | 'warn' | 'error'

export interface PageStatus {
  readonly text: string
  readonly kind: StatusKind
}

/** The page's connection to the dev server; `none` for a page without one. */
export type PageLink = 'none' | 'connecting' | 'open' | 'lost'

export interface PageStatusInput {
  readonly link: PageLink
  /** The latest build failed; the page shows the one before it. */
  readonly buildFailed: boolean
  readonly target: PageTarget
  /** The app of `wear dev --target` on its way to the device, or stopped on it. */
  readonly run?: TargetRun
}

const isReplay = (target: PageTarget): boolean =>
  target.kind === 'device' && target.session.replay === true

export const pageStatus = ({ link, buildFailed, target, run }: PageStatusInput): PageStatus => {
  if (link === 'lost') {
    return { text: 'wear dev does not answer, trying again', kind: 'warn' }
  }
  if (buildFailed) {
    return { text: 'Build failed', kind: 'error' }
  }
  if (run && !isReplay(target)) {
    return runStatus(run)
  }
  if (target.kind === 'web') {
    return link === 'connecting'
      ? { text: 'Connecting to wear dev', kind: 'warn' }
      : { text: 'Running on this computer', kind: 'info' }
  }
  if (target.session.replay) {
    return { text: 'Replay of a recording', kind: 'info' }
  }
  return target.session.status === 'connected'
    ? { text: 'Live from your watch', kind: 'ok' }
    : { text: 'The watch does not answer', kind: 'warn' }
}

export const stageNote = (target: PageTarget, run?: TargetRun): string => {
  if (target.kind === 'web') {
    if (run) {
      return `This is the copy on your computer. Your ${run.kind} appears here as soon as it is connected.`
    }
    return 'This copy runs on your computer, not on a watch.'
  }
  if (target.session.replay) {
    return 'This is a recording, played again on your computer.'
  }
  if (run) {
    return `This is the last screen the ${run.kind} sent.`
  }
  return target.session.status === 'connected'
    ? 'This is what your watch shows now. You can tap here or on the watch.'
    : 'This is the last screen the watch sent. Unlock the watch and open the app to go on.'
}
