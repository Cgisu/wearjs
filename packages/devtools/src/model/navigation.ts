import type { NavigateCommand, NavigationStackEntry } from '@wearjs/core/devtools'
import { parseJsonObject } from './input'
import type { ParseResult } from './input'
import type { NavigationEntry, SessionSnapshot } from './types'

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

export interface NavigationLine {
  readonly id: number
  readonly at: number
  readonly reason: NavigationReasonInfo
  /** The resulting stack as one line. */
  readonly path: string
  readonly depth: number
}

/** The history as lines, oldest first. */
export function navigationLines(history: readonly NavigationEntry[]): NavigationLine[] {
  return history.map(entry => ({
    id: entry.id,
    at: entry.at,
    reason: describeReason(entry.reason),
    path: formatStackPath(entry.stack),
    depth: Math.max(0, entry.stack.length - 1),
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
