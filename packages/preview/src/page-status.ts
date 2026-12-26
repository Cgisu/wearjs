import type { PageTarget } from './page-model'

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
}

export const pageStatus = ({ link, buildFailed, target }: PageStatusInput): PageStatus => {
  if (link === 'lost') {
    return { text: 'wear dev does not answer, trying again', kind: 'warn' }
  }
  if (buildFailed) {
    return { text: 'Build failed', kind: 'error' }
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

export const stageNote = (target: PageTarget): string => {
  if (target.kind === 'web') {
    return 'This copy runs on your computer, not on a watch.'
  }
  if (target.session.replay) {
    return 'This is a recording, played again on your computer.'
  }
  return target.session.status === 'connected'
    ? 'This is what your watch shows now. You can tap here or on the watch.'
    : 'This is the last screen the watch sent. Unlock the watch and open the app to go on.'
}
