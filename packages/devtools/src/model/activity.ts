import { callStatus, isSlowPending } from './bridge'
import { describeFrame, summaryFrame } from './frames'
import { describeOutcome, formatBytes, formatTime, formatValue } from './format'
import { requestStatus, shortUrl } from './requests'
import { DEFAULT_THRESHOLDS } from './thresholds'
import type { Thresholds } from './thresholds'
import type {
  ActionEntry,
  BridgeCall,
  BridgeNativeEvent,
  ConsoleEntry,
  RequestEntry,
  SessionSnapshot,
} from './types'

/*
 * The Activity panel's list: what the app did, in one order. Taps, plugin
 * calls, requests, native events and console entries keep their own lists in
 * the session; this puts them on one line of time, newest first.
 */

export type ActivityKind = 'tap' | 'call' | 'request' | 'event' | 'log'

/** How an entry stands out: what went well, what failed, what to look at. */
export type ActivityTone = 'ok' | 'problem' | 'warn' | 'none'

/** The entry behind a line, for the details. */
export type ActivitySource =
  | { readonly kind: 'tap'; readonly entry: ActionEntry }
  | { readonly kind: 'call'; readonly entry: BridgeCall }
  | { readonly kind: 'request'; readonly entry: RequestEntry }
  | { readonly kind: 'event'; readonly entry: BridgeNativeEvent }
  | { readonly kind: 'log'; readonly entry: ConsoleEntry }

export interface ActivityItem {
  /** Stable while the session holds the entry (`call:12`). */
  readonly key: string
  readonly seq: number
  readonly at: number
  readonly kind: ActivityKind
  /** `Storage.get`, `GET example.com/plan`, `Load plan`, `Screen dimmed`, or the text of a log. */
  readonly title: string
  /** What a call was given or an event carried, on one line. */
  readonly preview?: string
  /** `Done`, `Failed`, `200`, `Refused`, `Waiting`; empty when there is nothing to say. */
  readonly status: string
  /** The code of a failure (`PERMISSION_DENIED`, `BLOCKED`). */
  readonly code?: string
  readonly tone: ActivityTone
  readonly pending: boolean
  readonly durationMs?: number
  /** Who answered instead of the watch: the tools, or the plugin's development fallback. */
  readonly answeredBy?: 'tools' | 'fallback'
  /** Identical console entries in a row, collapsed into this line. */
  readonly count: number
  readonly source: ActivitySource
}

/** What the filter shows. */
export type ActivityFilter = 'all' | ActivityKind | 'problem' | 'warn' | 'pending'

const KIND_TITLES: Record<ActivityKind, string> = {
  tap: 'Tap',
  call: 'Call',
  request: 'Request',
  event: 'Event',
  log: 'Log',
}

export const activityKindTitle = (kind: ActivityKind): string => KIND_TITLES[kind]

/** The filters in the order the panel shows them. */
export const ACTIVITY_FILTERS: readonly {
  readonly id: ActivityFilter
  readonly title: string
  /** Shown only while something matches. */
  readonly optional?: boolean
}[] = [
  { id: 'all', title: 'All' },
  { id: 'tap', title: 'Taps' },
  { id: 'call', title: 'Plugin calls' },
  { id: 'request', title: 'Requests' },
  { id: 'event', title: 'Events' },
  { id: 'log', title: 'Logs' },
  { id: 'problem', title: 'Problems' },
  { id: 'warn', title: 'Warnings', optional: true },
  { id: 'pending', title: 'Waiting', optional: true },
]

const BACK = '__back'

/** An object without its braces, as `metric: "heartRate", value: 72`; nothing for no data. */
const previewOf = (value: unknown): { preview?: string } => {
  if (value === undefined || value === null) {
    return {}
  }
  const text =
    typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value)
          .map(([name, item]) => `${name}: ${formatValue(item, 60)}`)
          .join(', ')
      : formatValue(value)
  return text === '' ? {} : { preview: text.length > 120 ? `${text.slice(0, 119)}…` : text }
}

const tapItem = (entry: ActionEntry): ActivityItem => {
  const went = entry.outcome === 'handled' || entry.outcome === 'back'
  return {
    key: `tap:${entry.id}`,
    seq: entry.seq,
    at: entry.startedAt ?? entry.at,
    kind: 'tap',
    title: entry.handlerId === BACK ? 'Back' : (entry.label ?? entry.nodeType ?? entry.handlerId),
    status: went ? '' : describeOutcome(entry.outcome),
    tone: went ? 'none' : entry.outcome === 'error' ? 'problem' : 'warn',
    pending: false,
    count: 1,
    source: { kind: 'tap', entry },
  }
}

const callItem = (entry: BridgeCall, latestAt: number, slowPendingMs: number): ActivityItem => {
  const status = callStatus(entry)
  return {
    key: `call:${entry.seq}`,
    seq: entry.seq,
    at: entry.at,
    kind: 'call',
    title: `${entry.plugin}.${entry.method}`,
    ...previewOf(entry.args),
    status: status === 'ok' ? 'Done' : status === 'error' ? 'Failed' : 'Waiting',
    ...(entry.code === undefined ? {} : { code: entry.code }),
    tone:
      status === 'error'
        ? 'problem'
        : status === 'ok'
          ? 'ok'
          : isSlowPending(entry, latestAt, slowPendingMs)
            ? 'warn'
            : 'none',
    pending: entry.pending,
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
    ...(entry.simulated
      ? { answeredBy: 'tools' as const }
      : entry.fallback
        ? { answeredBy: 'fallback' as const }
        : {}),
    count: 1,
    source: { kind: 'call', entry },
  }
}

const requestItem = (entry: RequestEntry): ActivityItem => {
  const status = requestStatus(entry)
  const texts = {
    pending: 'Waiting',
    refused: 'Refused',
    failed: 'Failed',
    ok: entry.status === undefined ? 'Done' : String(entry.status),
    'http-error': String(entry.status),
  }
  return {
    key: `request:${entry.key}`,
    seq: entry.key,
    at: entry.at,
    kind: 'request',
    title: `${entry.method} ${shortUrl(entry.url)}`,
    status: texts[status],
    ...(entry.code === undefined ? {} : { code: entry.code }),
    tone: status === 'ok' ? 'ok' : status === 'pending' ? 'none' : 'problem',
    pending: entry.pending,
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
    count: 1,
    source: { kind: 'request', entry },
  }
}

const field = (data: unknown, name: string): unknown =>
  typeof data === 'object' && data !== null ? (data as Record<string, unknown>)[name] : undefined

const eventTitle = (entry: BridgeNativeEvent): string => {
  if (entry.plugin === 'Ui') {
    const phase = field(entry.data, 'phase')
    const state = field(entry.data, 'state')
    if (entry.event === 'lifecycle' && typeof phase === 'string') {
      return `App is ${phase}`
    }
    if (entry.event === 'display' && (state === 'dimmed' || state === 'on')) {
      return state === 'dimmed' ? 'Screen dimmed' : 'Screen on'
    }
  }
  return `${entry.plugin}.${entry.event}`
}

const eventItem = (entry: BridgeNativeEvent): ActivityItem => ({
  key: `event:${entry.id}`,
  seq: entry.id,
  at: entry.at,
  kind: 'event',
  title: eventTitle(entry),
  ...(entry.plugin === 'Ui' ? {} : previewOf(entry.data)),
  status: '',
  tone: 'none',
  pending: false,
  count: 1,
  source: { kind: 'event', entry },
})

const logItem = (entry: ConsoleEntry): ActivityItem => ({
  key: `log:${entry.id}`,
  seq: entry.seq,
  at: entry.lastAt,
  kind: 'log',
  title: entry.text,
  status: entry.level === 'error' ? 'Error' : entry.level === 'warn' ? 'Warning' : '',
  tone: entry.level === 'error' ? 'problem' : entry.level === 'warn' ? 'warn' : 'none',
  pending: false,
  count: entry.count,
  source: { kind: 'log', entry },
})

/**
 * The runtime's own traffic with the shell: the payloads it sends, and the
 * taps the shell reports, which the list has as taps. A call that failed is
 * listed all the same.
 */
const isInternalCall = (call: BridgeCall): boolean =>
  call.plugin === 'Ui' && call.error === undefined
const isInternalEvent = (event: BridgeNativeEvent): boolean =>
  event.plugin === 'Ui' && event.event === 'action'

/** Everything the session holds, newest first. */
export function activityItems(
  snapshot: Pick<SessionSnapshot, 'actions' | 'bridge' | 'requests' | 'console' | 'latestAt'>,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): ActivityItem[] {
  const items = [
    ...snapshot.actions.map(tapItem),
    ...snapshot.bridge.calls
      .filter(call => !isInternalCall(call))
      .map(call => callItem(call, snapshot.latestAt, thresholds.slowPendingMs)),
    ...snapshot.requests.entries.map(requestItem),
    ...snapshot.bridge.events.filter(event => !isInternalEvent(event)).map(eventItem),
    ...snapshot.console.entries.map(logItem),
  ]
  return items.sort((a, b) => b.seq - a.seq)
}

const matchesFilter = (item: ActivityItem, filter: ActivityFilter): boolean => {
  switch (filter) {
    case 'all':
      return true
    case 'problem':
    case 'warn':
      return item.tone === filter
    case 'pending':
      return item.pending
    default:
      return item.kind === filter
  }
}

const haystack = (item: ActivityItem): string => {
  const { source } = item
  const parts = [
    item.title,
    item.preview ?? '',
    item.status,
    item.code ?? '',
    activityKindTitle(item.kind),
    item.answeredBy === 'fallback' ? 'fallback' : '',
  ]
  if (source.kind === 'call') {
    parts.push(source.entry.error ?? '')
  } else if (source.kind === 'request') {
    parts.push(source.entry.url, source.entry.error ?? '')
  } else if (source.kind === 'event') {
    parts.push(source.entry.plugin, source.entry.event)
  } else if (source.kind === 'log') {
    parts.push(
      source.entry.level,
      source.entry.context ?? '',
      ...source.entry.stack.map(frame => frame.text),
    )
  }
  return parts.join(' ').toLowerCase()
}

/** The items that pass the filter and hold the text, case ignored. */
export function filterActivity(
  items: readonly ActivityItem[],
  filter: ActivityFilter,
  text = '',
): ActivityItem[] {
  const needle = text.trim().toLowerCase()
  return items.filter(
    item => matchesFilter(item, filter) && (needle === '' || haystack(item).includes(needle)),
  )
}

/** How many items each filter shows. */
export function activityCounts(items: readonly ActivityItem[]): Record<ActivityFilter, number> {
  const counts = Object.fromEntries(ACTIVITY_FILTERS.map(({ id }) => [id, 0])) as Record<
    ActivityFilter,
    number
  >
  for (const item of items) {
    for (const { id } of ACTIVITY_FILTERS) {
      if (matchesFilter(item, id)) {
        counts[id]++
      }
    }
  }
  return counts
}

/** Lines that failed: the badge of the Activity tab. */
export const activityProblems = (snapshot: SessionSnapshot): number =>
  activityItems(snapshot).filter(item => item.tone === 'problem').length

/** `3 ms`, `0.4 ms`, `1.1 s`. */
export const formatDuration = (ms: number): string =>
  ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms * 10) / 10} ms`

const asText = (value: unknown): string => {
  if (typeof value === 'string') {
    return value
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

const detailLines = (item: ActivityItem): string[] => {
  const { source } = item
  const lines: string[] = []
  const add = (name: string, value: unknown): void => {
    if (value !== undefined) {
      lines.push(`${name}: ${asText(value)}`)
    }
  }
  switch (source.kind) {
    case 'tap':
      add('Value', source.entry.value)
      break
    case 'call':
      add('Arguments', source.entry.args)
      add('Result', source.entry.result)
      add('Error', source.entry.error)
      break
    case 'request':
      add('URL', source.entry.url)
      add('Headers', source.entry.headers)
      add('Body', source.entry.body)
      add(
        'Response size',
        source.entry.responseBytes === undefined
          ? undefined
          : formatBytes(source.entry.responseBytes),
      )
      add('Error', source.entry.error)
      break
    case 'event':
      add('Data', source.entry.data)
      break
    case 'log': {
      add('Context', source.entry.context)
      const first = summaryFrame(source.entry.stack)
      add('At', first && describeFrame(first))
      lines.push(...source.entry.stack.map(frame => `  ${describeFrame(frame)}`))
      break
    }
  }
  return lines
}

/** One item as plain text: what Copy puts on the clipboard. */
export function activityText(item: ActivityItem): string {
  const answered =
    item.answeredBy === 'tools'
      ? 'answered by the developer tools'
      : item.answeredBy === 'fallback'
        ? 'development fallback'
        : ''
  const head = [
    formatTime(item.at),
    activityKindTitle(item.kind),
    item.title,
    item.status,
    item.code ?? '',
    item.durationMs === undefined ? '' : formatDuration(item.durationMs),
    item.count > 1 ? `${item.count} times` : '',
    answered,
  ]
    .filter(part => part !== '')
    .join('  ')
  return [head, ...detailLines(item)].join('\n')
}

/** Several items as plain text, oldest first, as a log reads. */
export const activityListText = (items: readonly ActivityItem[]): string =>
  [...items].reverse().map(activityText).join('\n')
