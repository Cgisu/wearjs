import type { NavigateCommand, NavigationStackEntry } from '@wearjs/core/devtools'
import { parseJsonObject } from './input'
import type { ParseResult } from './input'
import type { NavigationEntry, NavigationOpenEntry, SessionSnapshot } from './types'

/** `home > details > settings`; `(empty)` before the first navigation. */
export function formatStackPath(stack: readonly NavigationStackEntry[]): string {
  return stack.length === 0 ? '(empty)' : stack.map(frame => frame.screenId).join(' > ')
}

export interface NavigationReasonInfo {
  readonly reason: string
  readonly title: string
  readonly explanation: string
  /** A guard stopped the navigation; the stack shown is the one that stayed. */
  readonly blocked: boolean
}

const REASONS: Record<string, [string, string]> = {
  push: ['Push', 'A screen was pushed onto the stack.'],
  back: ['Back', 'The top screen was popped.'],
  redirect: ['Redirect', 'A guard redirected the navigation to another screen.'],
  blocked: ['Blocked', 'A guard refused the navigation; the stack did not change.'],
  snapshot: ['Snapshot', 'The stack as reported on request.'],
}

export function describeReason(reason: string): NavigationReasonInfo {
  const known = REASONS[reason]
  return {
    reason,
    title: known?.[0] ?? reason,
    explanation: known?.[1] ?? 'A reason this inspector does not know.',
    blocked: reason === 'blocked',
  }
}

export interface OpenOutcomeInfo {
  readonly outcome: string
  readonly title: string
  readonly explanation: string
  /** The request did not open its screen: a guard refused it or it failed the checks. */
  readonly failed: boolean
}

const OUTCOMES: Record<string, [string, string]> = {
  opened: ['Opened', "The request's screen was pushed onto the stack."],
  replaced: [
    'Replaced',
    "The top screen was the request's screen with other params; the request's screen took its place.",
  ],
  unchanged: [
    'Unchanged',
    "The top screen was already the request's screen with equal params; the stack did not change.",
  ],
  ignored: [
    'Ignored',
    "The app's onOpen ignored the request, or the request named no screen; the stack did not change.",
  ],
  refused: ['Refused', "The guard of the request's screen refused it; the stack did not change."],
  dropped: [
    'Dropped',
    'The request failed its checks: the screen does not exist or does not declare open, or open refused the params. The stack did not change.',
  ],
}

/** What became of an open request, for the history line. */
export function describeOpenOutcome(outcome: string): OpenOutcomeInfo {
  const known = OUTCOMES[outcome]
  return {
    outcome,
    title: known?.[0] ?? outcome,
    explanation: known?.[1] ?? 'An outcome this inspector does not know.',
    failed: outcome === 'refused' || outcome === 'dropped',
  }
}

/** The open request of a history line. */
export interface NavigationOpenLine {
  readonly source: string
  readonly route?: string
  readonly outcome: OpenOutcomeInfo
  /** For example `open request from devtools for detail`. */
  readonly text: string
}

const openLine = (open: NavigationOpenEntry): NavigationOpenLine => ({
  source: open.source,
  ...(open.route === undefined ? {} : { route: open.route }),
  outcome: describeOpenOutcome(open.outcome),
  text: `open request from ${open.source}${open.route === undefined ? '' : ` for ${open.route}`}`,
})

export interface NavigationLine {
  readonly id: number
  readonly at: number
  readonly reason: NavigationReasonInfo
  /** The resulting stack as one line. */
  readonly path: string
  readonly depth: number
  /** Present when an open request caused the event; the line then shows its outcome. */
  readonly open?: NavigationOpenLine
}

/** The history as lines, oldest first. */
export function navigationLines(history: readonly NavigationEntry[]): NavigationLine[] {
  return history.map(entry => ({
    id: entry.id,
    at: entry.at,
    reason: describeReason(entry.reason),
    path: formatStackPath(entry.stack),
    depth: Math.max(0, entry.stack.length - 1),
    ...(entry.open === undefined ? {} : { open: openLine(entry.open) }),
  }))
}

/** Back is possible from depth 1 on. */
export const canGoBack = (stack: readonly NavigationStackEntry[]): boolean => stack.length > 1

/** Screen ids seen in this session, in the order they first appeared. */
export function knownScreenIds(
  snapshot: Pick<SessionSnapshot, 'navigation' | 'renders' | 'render'>,
): string[] {
  const seen = new Set<string>()
  const add = (id: string): void => {
    if (id !== '') {
      seen.add(id)
    }
  }
  for (const entry of snapshot.navigation.history) {
    entry.stack.forEach(frame => add(frame.screenId))
  }
  snapshot.navigation.stack.forEach(frame => add(frame.screenId))
  snapshot.renders.forEach(render => add(render.screenId))
  if (snapshot.render) {
    add(snapshot.render.screenId)
  }
  return Array.from(seen)
}

/** Validate the navigate form: a screen id and optional JSON object params. */
export function navigateCommand(
  screenId: string,
  paramsText: string,
): ParseResult<NavigateCommand> {
  const id = screenId.trim()
  if (id === '') {
    return { ok: false, message: 'Enter a screen id.' }
  }
  const params = parseJsonObject(paramsText)
  if (!params.ok) {
    return params
  }
  return {
    ok: true,
    value:
      params.value === undefined
        ? { type: 'navigate', screenId: id }
        : { type: 'navigate', screenId: id, params: params.value },
  }
}

/**
 * Validate the open request form: a route, optional JSON object params and
 * an optional JSON object detail. The command is `navigate` with `open`: the
 * app runs it as an open request from the developer tools while it runs, so
 * the screen must declare `open`, the app's `onOpen` and the screen's guard
 * run, and the `navigation` event that follows carries the outcome.
 */
export function openRequestCommand(
  route: string,
  paramsText: string,
  detailText: string,
): ParseResult<NavigateCommand> {
  const id = route.trim()
  if (id === '') {
    return { ok: false, message: 'Enter a route: the id of a screen that declares open.' }
  }
  const params = parseJsonObject(paramsText)
  if (!params.ok) {
    return params
  }
  const detail = parseJsonObject(detailText)
  if (!detail.ok) {
    return { ok: false, message: detail.message.replace(/^Params /, 'Detail ') }
  }
  return {
    ok: true,
    value: {
      type: 'navigate',
      screenId: id,
      ...(params.value === undefined ? {} : { params: params.value }),
      open: {
        source: 'devtools',
        ...(detail.value === undefined ? {} : { detail: detail.value }),
      },
    },
  }
}
