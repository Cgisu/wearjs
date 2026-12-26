import type {
  ActionEvent,
  BridgeEvent,
  ErrorEvent,
  FailureTablesEvent,
  HelloEvent,
  LogEvent,
  NavigationEvent,
  PluginAnswersEvent,
  RenderEvent,
  RequestEvent,
  StateEvent,
} from '@wearjs/core/devtools'
import { DEVTOOLS_PROTOCOL_VERSION } from '@wearjs/core/devtools'
import { SCHEMA_VERSION } from '@wearjs/ui'
import { createEventLog } from './event-log'
import { parseStack } from './format'
import { buildTree, countNodes } from './tree'
import { readAnswers, readFailureTables } from './answers'
import type {
  ActionEntry,
  AnswersModel,
  BridgeCall,
  Compatibility,
  BridgeModel,
  BridgeNativeEvent,
  ConsoleEntry,
  ConsoleLevel,
  DisplayModel,
  ConsoleState,
  NavigationOpenEntry,
  NavigationState,
  PerformanceStats,
  RenderSummary,
  RequestEntry,
  RequestsModel,
  Session,
  SessionLimits,
  SessionOptions,
  SessionSection,
  SessionSnapshot,
  StateChange,
  StateModel,
  StateScope,
  TreeNode,
} from './types'

export const DEFAULT_LIMITS: SessionLimits = {
  renders: 50,
  console: 500,
  actions: 200,
  navigation: 100,
  state: 100,
  bridge: 200,
  requests: 200,
}

/** How many renders keep their tree, to name the node of an action. */
const HELD_TREES = 8

/**
 * The node an action came from: the one with its handler, and for rows that
 * share a handler the one that sends its value.
 */
const nodeOfAction = (
  tree: TreeNode | null | undefined,
  handlerId: string,
  value: unknown,
): TreeNode | undefined => {
  let found: TreeNode | undefined
  const visit = (node: TreeNode): boolean => {
    if (node.action?.handlerId === handlerId) {
      if (node.action.value === undefined || node.action.value === value) {
        found = node
        return true
      }
      found ??= node
    }
    return node.children.some(visit)
  }
  if (tree) {
    visit(tree)
  }
  return found
}

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && isFinite(value) ? value : fallback

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback

/** The `open` field of a navigation event, read defensively; undefined when it is not an object. */
const openOf = (value: unknown): NavigationOpenEntry | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const open = value as Record<string, unknown>
  return {
    source: str(open.source, '?'),
    ...(typeof open.route === 'string' ? { route: open.route } : {}),
    outcome: str(open.outcome, 'unknown'),
  }
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** Append to a bounded list without mutating it. */
const append = <T>(list: readonly T[], item: T, limit: number): T[] => {
  const next = [...list, item]
  return next.length > limit ? next.slice(next.length - limit) : next
}

const EMPTY_PERFORMANCE: PerformanceStats = {
  renderCount: 0,
  rendersLastSecond: 0,
  averageBytes: 0,
  maxBytes: 0,
  averageDurationMs: 0,
  maxDurationMs: 0,
}

/**
 * Whether an app that speaks `protocolVersion` and `schemaVersion` can be
 * inspected by these tools: equal numbers only.
 */
export const compatibilityOf = (protocolVersion: number, schemaVersion: number): Compatibility => {
  if (protocolVersion !== DEVTOOLS_PROTOCOL_VERSION) {
    return {
      ok: false,
      protocol: 'devtools',
      app: protocolVersion,
      tools: DEVTOOLS_PROTOCOL_VERSION,
      message:
        `This app speaks developer-tools protocol ${protocolVersion}; these tools speak ${DEVTOOLS_PROTOCOL_VERSION}. ` +
        "Use the tools of the wear.js version the app was built with, or update the project's @wearjs packages and rebuild.",
    }
  }
  if (schemaVersion !== SCHEMA_VERSION) {
    return {
      ok: false,
      protocol: 'schema',
      app: schemaVersion,
      tools: SCHEMA_VERSION,
      message: `This app renders schema version ${schemaVersion}; these tools read ${SCHEMA_VERSION}. The tree and the preview are not shown.`,
    }
  }
  return { ok: true }
}

const NO_ANSWERS: AnswersModel = {
  reported: false,
  plugins: [],
  tables: [],
  shell: [],
  active: [],
}

const initial = (): SessionSnapshot => ({
  version: 0,
  connection: { status: 'waiting', compatibility: { ok: true } },
  eventCount: 0,
  latestAt: 0,
  unknownEvents: 0,
  render: null,
  renders: [],
  console: { entries: [], errors: 0, warnings: 0 },
  actions: [],
  navigation: { stack: [], history: [] },
  state: { app: null, stores: [] },
  bridge: { calls: [], events: [], pending: 0 },
  requests: { entries: [], pending: 0 },
  performance: EMPTY_PERFORMANCE,
  answers: NO_ANSWERS,
  display: { phase: null, dimmed: false, rendersWhileDimmed: 0 },
})

/**
 * The display model after a `Ui` event: `lifecycle` sets the phase, and
 * `active` means the screen is on, as the runtime reads it; `display` sets
 * whether the screen is dimmed. Other events leave it.
 */
const displayAfter = (display: DisplayModel, event: string, data: unknown): DisplayModel => {
  const value = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {}
  if (event === 'lifecycle' && typeof value.phase === 'string') {
    return {
      ...display,
      phase: value.phase,
      dimmed: value.phase === 'active' ? false : display.dimmed,
    }
  }
  if (event === 'display' && (value.state === 'dimmed' || value.state === 'on')) {
    return { ...display, dimmed: value.state === 'dimmed' }
  }
  return display
}

/**
 * The model behind every inspector panel: consumes protocol events, keeps the
 * derived state, and publishes immutable snapshots. It is the only place
 * where protocol semantics live and it needs neither a DOM nor a framework.
 */
export function createSession(options: SessionOptions = {}): Session {
  const limits: SessionLimits = { ...DEFAULT_LIMITS, ...options.limits }
  let snapshot = initial()
  const listeners = new Set<(snapshot: SessionSnapshot) => void>()
  let batching = 0
  let dirty = false

  // Ids for entries that have no id of their own, and the running figures
  // behind `performance`. Snapshots never expose these directly.
  let nextId = 0
  let renderTimes: number[] = []
  let totalBytes = 0
  let totalDuration = 0
  let latestAt = 0
  let performance = EMPTY_PERFORMANCE
  // The trees of the latest renders, by render id: an action names the render
  // it came from, which may not be the latest any more.
  const trees = new Map<number, TreeNode | null>()
  // The events as they arrived, for a saved session.
  const log = createEventLog(limits)

  const publish = (): void => {
    if (batching > 0) {
      dirty = true
      return
    }
    for (const listener of Array.from(listeners)) {
      listener(snapshot)
    }
  }

  const update = (part: Partial<SessionSnapshot>): void => {
    snapshot = { ...snapshot, ...part, version: snapshot.version + 1 }
    publish()
  }

  // The figures as of the newest event; keeps the previous object when nothing
  // changed so subscribers can compare by identity.
  const perfStats = (): PerformanceStats => {
    const cutoff = latestAt - 1000
    const fresh = {
      ...performance,
      rendersLastSecond: renderTimes.filter(at => at >= cutoff).length,
    }
    const shown = snapshot.performance
    return Object.keys(fresh).every(
      key => fresh[key as keyof PerformanceStats] === shown[key as keyof PerformanceStats],
    )
      ? shown
      : fresh
  }

  const capabilitiesOf = (value: unknown): { capabilities?: Record<string, boolean> } => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return {}
    }
    const capabilities: Record<string, boolean> = {}
    for (const [key, flag] of Object.entries(value)) {
      if (typeof flag === 'boolean') {
        capabilities[key] = flag
      }
    }
    return { capabilities }
  }

  const onHello = (event: HelloEvent): Partial<SessionSnapshot> => {
    const protocolVersion = num(event.protocolVersion)
    const schemaVersion = num(event.schemaVersion)
    return {
      connection: {
        status: 'connected',
        hello: {
          appId: typeof event.appId === 'string' ? event.appId : undefined,
          platform: str(event.platform, 'unknown'),
          protocolVersion,
          schemaVersion,
          ...capabilitiesOf(event.capabilities),
          at: event.at,
        },
        compatibility: compatibilityOf(protocolVersion, schemaVersion),
      },
    }
  }

  const onRender = (event: RenderEvent): Partial<SessionSnapshot> => {
    const tree = buildTree(
      event.payload,
      typeof event.renderId === 'number' ? event.renderId : undefined,
    )
    const summary: RenderSummary = {
      renderId: num(event.renderId),
      screenId: str(event.screenId),
      depth: num(event.depth),
      bytes: num(event.bytes),
      durationMs: num(event.durationMs),
      at: event.at,
      nodeCount: countNodes(tree),
    }
    if (typeof event.renderId === 'number') {
      trees.delete(event.renderId)
      trees.set(event.renderId, tree)
      if (trees.size > HELD_TREES) {
        trees.delete(trees.keys().next().value as number)
      }
    }
    const previous = performance
    const count = previous.renderCount + 1
    totalBytes += summary.bytes
    totalDuration += summary.durationMs
    renderTimes = renderTimes.filter(at => at >= latestAt - 1000)
    renderTimes.push(event.at)
    performance = {
      renderCount: count,
      rendersLastSecond: 0,
      averageBytes: totalBytes / count,
      maxBytes: Math.max(previous.maxBytes, summary.bytes),
      averageDurationMs: totalDuration / count,
      maxDurationMs: Math.max(previous.maxDurationMs, summary.durationMs),
    }
    const display = snapshot.display.dimmed
      ? { ...snapshot.display, rendersWhileDimmed: snapshot.display.rendersWhileDimmed + 1 }
      : snapshot.display
    return {
      render: { ...summary, payload: event.payload, tree },
      renders: append(snapshot.renders, summary, limits.renders),
      display,
    }
  }

  const addConsole = (
    level: ConsoleLevel,
    text: string,
    at: number,
    context: string | undefined,
    stackText: string | undefined,
    headline: string | undefined,
  ): Partial<SessionSnapshot> => {
    const current = snapshot.console
    const stack = parseStack(stackText, headline)
    const last = current.entries[current.entries.length - 1]
    const same =
      last !== undefined &&
      last.level === level &&
      last.text === text &&
      last.context === context &&
      last.stack.length === stack.length &&
      last.stack.every((frame, i) => frame.text === stack[i].text)
    const entry: ConsoleEntry = same
      ? { ...last, count: last.count + 1, lastAt: at, seq: ++nextId }
      : { id: ++nextId, level, text, context, stack, at, lastAt: at, count: 1, seq: nextId }
    const entries = same
      ? [...current.entries.slice(0, -1), entry]
      : append(current.entries, entry, limits.console)
    const next: ConsoleState = {
      entries,
      errors: current.errors + (level === 'error' ? 1 : 0),
      warnings: current.warnings + (level === 'warn' ? 1 : 0),
    }
    return { console: next }
  }

  const onLog = (event: LogEvent): Partial<SessionSnapshot> => {
    const level: ConsoleLevel =
      event.level === 'debug' || event.level === 'warn' || event.level === 'error'
        ? event.level
        : 'info'
    return addConsole(level, str(event.message), event.at, undefined, undefined, undefined)
  }

  const onError = (event: ErrorEvent): Partial<SessionSnapshot> => {
    const headline = `${str(event.name, 'Error')}: ${str(event.message)}`
    return addConsole(
      'error',
      headline,
      event.at,
      typeof event.context === 'string' ? event.context : undefined,
      typeof event.stack === 'string' ? event.stack : undefined,
      headline,
    )
  }

  // The place of an action that started at `startedAt`: before the first entry
  // that is not older. Its handler reported those entries before the action.
  const placeBefore = (startedAt: number): number => {
    const { console: lines, bridge, requests } = snapshot
    let first = Infinity
    const consider = (at: number, seq: number): void => {
      if (at >= startedAt && seq < first) {
        first = seq
      }
    }
    lines.entries.forEach(entry => consider(entry.lastAt, entry.seq))
    bridge.calls.forEach(call => consider(call.at, call.seq))
    bridge.events.forEach(item => consider(item.at, item.id))
    requests.entries.forEach(entry => consider(entry.at, entry.key))
    return first === Infinity ? nextId : first - 0.5
  }

  const onAction = (event: ActionEvent): Partial<SessionSnapshot> => {
    const id = ++nextId
    const node = nodeOfAction(
      typeof event.renderId === 'number' ? trees.get(event.renderId) : undefined,
      str(event.handlerId),
      event.value,
    )
    const entry: ActionEntry = {
      id,
      ...(typeof event.startedAt === 'number'
        ? { startedAt: event.startedAt, seq: placeBefore(event.startedAt) }
        : { seq: id }),
      ...(node === undefined
        ? {}
        : { nodeType: node.type, ...(node.label === '' ? {} : { label: node.label }) }),
      handlerId: str(event.handlerId),
      value: event.value,
      renderId: typeof event.renderId === 'number' ? event.renderId : undefined,
      outcome: str(event.outcome, 'unknown'),
      at: event.at,
    }
    return { actions: append(snapshot.actions, entry, limits.actions) }
  }

  const onNavigation = (event: NavigationEvent): Partial<SessionSnapshot> => {
    const stack = (Array.isArray(event.stack) ? event.stack : []).map(frame => ({
      screenId: str(frame?.screenId),
      params: frame?.params,
    }))
    const open = openOf(event.open)
    const navigation: NavigationState = {
      stack,
      history: append(
        snapshot.navigation.history,
        {
          id: ++nextId,
          stack,
          reason: str(event.reason, 'unknown'),
          at: event.at,
          ...(open === undefined ? {} : { open }),
        },
        limits.navigation,
      ),
    }
    return { navigation }
  }

  const onState = (event: StateEvent): Partial<SessionSnapshot> => {
    const changedKeys = strings(event.changedKeys)
    const change: StateChange = { at: event.at, changedKeys, state: event.state }
    const scopeOf = (previous: StateScope | undefined, name?: string): StateScope => ({
      name,
      state: event.state,
      changedKeys,
      at: event.at,
      timeline: append(previous?.timeline ?? [], change, limits.state),
    })
    const current = snapshot.state
    let next: StateModel
    if (event.scope === 'store') {
      const name = str(event.store, 'store')
      const index = current.stores.findIndex(store => store.name === name)
      const stores = current.stores.slice()
      if (index === -1) {
        stores.push(scopeOf(undefined, name))
      } else {
        stores[index] = scopeOf(current.stores[index], name)
      }
      next = { ...current, stores }
    } else {
      next = { ...current, app: scopeOf(current.app ?? undefined) }
    }
    return { state: next }
  }

  const onBridge = (event: BridgeEvent): Partial<SessionSnapshot> => {
    const bridge = snapshot.bridge
    if (event.phase === 'event') {
      const entry: BridgeNativeEvent = {
        id: ++nextId,
        plugin: str(event.plugin),
        event: str(event.event),
        data: event.data,
        at: event.at,
      }
      const events = append(bridge.events, entry, limits.bridge)
      if (entry.plugin === 'Ui') {
        return {
          bridge: { ...bridge, events },
          display: displayAfter(snapshot.display, entry.event, event.data),
        }
      }
      return { bridge: { ...bridge, events } }
    }
    const id = str(event.callbackId)
    let calls: BridgeCall[]
    if (event.phase === 'request') {
      const call: BridgeCall = {
        id,
        seq: ++nextId,
        plugin: str(event.plugin),
        method: str(event.method),
        args: event.args,
        pending: true,
        at: event.at,
        ...(event.fallback === true ? { fallback: true } : {}),
      }
      calls = append(bridge.calls, call, limits.bridge)
    } else if (event.phase === 'response') {
      const error = typeof event.error === 'string' && event.error !== '' ? event.error : undefined
      const code = typeof event.code === 'string' && event.code !== '' ? event.code : undefined
      const index = findLastIndex(bridge.calls, call => call.id === id && call.pending)
      const base: BridgeCall =
        index === -1
          ? {
              id,
              seq: ++nextId,
              plugin: str(event.plugin),
              method: str(event.method),
              pending: true,
              at: event.at,
            }
          : bridge.calls[index]
      const settled: BridgeCall = {
        ...base,
        pending: false,
        durationMs: typeof event.durationMs === 'number' ? event.durationMs : undefined,
        ...(error === undefined ? { result: event.data } : { error }),
        ...(error !== undefined && code !== undefined ? { code } : {}),
        ...(event.simulated === true ? { simulated: true } : {}),
        ...(event.fallback === true ? { fallback: true } : {}),
      }
      if (index === -1) {
        calls = append(bridge.calls, settled, limits.bridge)
      } else {
        calls = bridge.calls.slice()
        calls[index] = settled
      }
    } else {
      return {}
    }
    const model: BridgeModel = {
      ...bridge,
      calls,
      pending: calls.filter(call => call.pending).length,
    }
    return { bridge: model }
  }

  // A response settles the latest pending request with its id; one whose
  // request is no longer held is listed on its own.
  const onRequest = (event: RequestEvent): Partial<SessionSnapshot> => {
    const current = snapshot.requests
    const callId = num(event.id)
    const text = (value: unknown): string | undefined =>
      typeof value === 'string' && value !== '' ? value : undefined
    const count = (value: unknown): number | undefined =>
      typeof value === 'number' && isFinite(value) ? value : undefined
    let entries: RequestEntry[]
    if (event.phase === 'request') {
      const body = typeof event.body === 'string' ? event.body : undefined
      const requestBytes = count(event.requestBytes)
      const entry: RequestEntry = {
        key: ++nextId,
        callId,
        method: str(event.method, 'GET'),
        url: str(event.url),
        ...(headersOf(event.headers) ?? {}),
        ...(body === undefined ? {} : { body }),
        ...(requestBytes === undefined ? {} : { requestBytes }),
        pending: true,
        at: event.at,
      }
      entries = append(current.entries, entry, limits.requests)
    } else if (event.phase === 'response') {
      const index = findLastIndex(
        current.entries,
        entry => entry.callId === callId && entry.pending,
      )
      const base: RequestEntry =
        index === -1
          ? {
              key: ++nextId,
              callId,
              method: str(event.method, 'GET'),
              url: str(event.url),
              pending: true,
              at: event.at,
            }
          : current.entries[index]
      const error = text(event.error)
      const status = count(event.status)
      const responseBytes = count(event.responseBytes)
      const durationMs = count(event.durationMs)
      const code = text(event.code)
      const refused = text(event.refused)
      const settled: RequestEntry = {
        ...base,
        pending: false,
        ...(status === undefined || error !== undefined ? {} : { status }),
        ...(responseBytes === undefined || error !== undefined ? {} : { responseBytes }),
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(error === undefined ? {} : { error }),
        ...(error === undefined || code === undefined ? {} : { code }),
        ...(error === undefined || refused === undefined ? {} : { refused }),
      }
      if (index === -1) {
        entries = append(current.entries, settled, limits.requests)
      } else {
        entries = current.entries.slice()
        entries[index] = settled
      }
    } else {
      return {}
    }
    const requests: RequestsModel = {
      entries,
      pending: entries.filter(entry => entry.pending).length,
    }
    return { requests }
  }

  const apply = (event: unknown): void => {
    log.add(event)
    const known = isEventShape(event)
    // A session that speaks another developer-tools protocol is read up to
    // its hello only: what follows cannot be trusted to mean what it says.
    const compatibility = snapshot.connection.compatibility
    if (
      known &&
      event.type !== 'hello' &&
      !compatibility.ok &&
      compatibility.protocol === 'devtools'
    ) {
      update({ eventCount: snapshot.eventCount + 1 })
      return
    }
    let part: Partial<SessionSnapshot> | undefined
    if (known) {
      latestAt = Math.max(latestAt, event.at)
      switch (event.type) {
        case 'hello':
          part = onHello(event as HelloEvent)
          break
        case 'render':
          part = onRender(event as RenderEvent)
          break
        case 'action':
          part = onAction(event as ActionEvent)
          break
        case 'navigation':
          part = onNavigation(event as NavigationEvent)
          break
        case 'state':
          part = onState(event as StateEvent)
          break
        case 'bridge':
          part = onBridge(event as BridgeEvent)
          break
        case 'request':
          part = onRequest(event as RequestEvent)
          break
        case 'log':
          part = onLog(event as LogEvent)
          break
        case 'error':
          part = onError(event as ErrorEvent)
          break
        case 'failureTables':
          part = { answers: readFailureTables(snapshot.answers, event as FailureTablesEvent) }
          break
        case 'pluginAnswers':
          part = { answers: readAnswers(snapshot.answers, event as PluginAnswersEvent) }
          break
        // A part of the result of a scenario run in the app (wear test
        // --target): kept in the log, with no panel of its own.
        case 'test':
          part = {}
          break
        // A record of a recording (wear dev --record): the dev server keeps
        // these out of a session, so one arrives only from another source.
        // Kept in the log, with no panel of its own.
        case 'record':
          part = {}
          break
      }
    }
    update({
      eventCount: snapshot.eventCount + 1,
      latestAt,
      unknownEvents: snapshot.unknownEvents + (part === undefined ? 1 : 0),
      ...part,
      performance: perfStats(),
    })
  }

  const batch = (fn: () => void): void => {
    batching++
    try {
      fn()
    } finally {
      batching--
      if (batching === 0 && dirty) {
        dirty = false
        publish()
      }
    }
  }

  return {
    get snapshot() {
      return snapshot
    },
    push(event) {
      apply(event)
    },
    pushAll(events) {
      batch(() => events.forEach(apply))
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    events() {
      return log.events()
    },
    reset() {
      log.reset()
      trees.clear()
      renderTimes = []
      totalBytes = 0
      totalDuration = 0
      latestAt = 0
      performance = EMPTY_PERFORMANCE
      nextId = 0
      update({ ...initial(), version: snapshot.version })
    },
    resolveStack(entryId, stack, resolved) {
      const entries = snapshot.console.entries
      const index = entries.findIndex(entry => entry.id === entryId && entry.stack === stack)
      if (index < 0 || resolved.length !== stack.length) {
        return
      }
      const next = [...entries]
      next[index] = {
        ...entries[index],
        stack: stack.map((frame, i) =>
          resolved[i] === undefined ? frame : { ...frame, resolved: resolved[i] },
        ),
      }
      update({ console: { ...snapshot.console, entries: next } })
    },
    clear(section: SessionSection) {
      log.clear(section)
      switch (section) {
        case 'renders':
          update({ renders: [] })
          break
        case 'console':
          update({ console: { entries: [], errors: 0, warnings: 0 } })
          break
        case 'actions':
          update({ actions: [] })
          break
        case 'navigation':
          update({ navigation: { ...snapshot.navigation, history: [] } })
          break
        case 'state':
          update({
            state: {
              app: snapshot.state.app && { ...snapshot.state.app, timeline: [] },
              stores: snapshot.state.stores.map(store => ({ ...store, timeline: [] })),
            },
          })
          break
        case 'bridge': {
          const calls = snapshot.bridge.calls.filter(call => call.pending)
          update({ bridge: { calls, events: [], pending: calls.length } })
          break
        }
        case 'requests': {
          const entries = snapshot.requests.entries.filter(entry => entry.pending)
          update({ requests: { entries, pending: entries.length } })
          break
        }
        case 'performance':
          renderTimes = []
          totalBytes = 0
          totalDuration = 0
          performance = EMPTY_PERFORMANCE
          update({ performance: perfStats() })
          break
      }
    },
  }
}

const KNOWN_TYPES = new Set([
  'hello',
  'render',
  'action',
  'navigation',
  'state',
  'bridge',
  'request',
  'log',
  'error',
  'failureTables',
  'pluginAnswers',
  'test',
  'record',
])

function isEventShape(value: unknown): value is { type: string; at: number } {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const event = value as { type?: unknown; at?: unknown }
  return (
    typeof event.type === 'string' && KNOWN_TYPES.has(event.type) && typeof event.at === 'number'
  )
}

/** The headers of a request event as text, when it carries any. */
function headersOf(value: unknown): { headers: Record<string, string> } | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const headers: Record<string, string> = {}
  for (const [name, item] of Object.entries(value)) {
    if (typeof item === 'string') {
      headers[name] = item
    }
  }
  return Object.keys(headers).length > 0 ? { headers } : undefined
}

function findLastIndex<T>(list: readonly T[], test: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) {
    if (test(list[i])) {
      return i
    }
  }
  return -1
}
