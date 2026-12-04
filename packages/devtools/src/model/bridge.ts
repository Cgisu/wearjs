import type { EmitPluginEventCommand } from '@wearjs/core/devtools'
import { parseJsonValue } from './input'
import type { ParseResult } from './input'
import { DEFAULT_THRESHOLDS } from './thresholds'
import type { BridgeCall, BridgeNativeEvent } from './types'

export type CallStatus = 'pending' | 'ok' | 'error'

export const callStatus = (call: BridgeCall): CallStatus =>
  call.pending ? 'pending' : call.error !== undefined ? 'error' : 'ok'

/** Plugin names in the order they first appear in calls, then in native events. */
export function bridgePlugins(
  calls: readonly BridgeCall[],
  events: readonly BridgeNativeEvent[],
): string[] {
  const seen = new Set<string>()
  calls.forEach(call => seen.add(call.plugin))
  events.forEach(event => seen.add(event.plugin))
  seen.delete('')
  return Array.from(seen)
}

/** Event names seen for one plugin (or for all when `plugin` is empty), in first-seen order. */
export function bridgeEventNames(events: readonly BridgeNativeEvent[], plugin = ''): string[] {
  const seen = new Set<string>()
  for (const event of events) {
    if ((plugin === '' || event.plugin === plugin) && event.event !== '') {
      seen.add(event.event)
    }
  }
  return Array.from(seen)
}

export interface CallFilter {
  /** Plugins to show; empty shows all. */
  readonly plugins?: ReadonlySet<string>
  /** Case-insensitive text matched against `plugin.method`, the status, the error and its code. */
  readonly text?: string
}

/** The calls that pass the filter, newest first. */
export function filterCalls(calls: readonly BridgeCall[], filter: CallFilter = {}): BridgeCall[] {
  const plugins = filter.plugins ?? new Set<string>()
  const needle = (filter.text ?? '').trim().toLowerCase()
  const kept = calls.filter(call => {
    if (plugins.size > 0 && !plugins.has(call.plugin)) {
      return false
    }
    if (needle === '') {
      return true
    }
    const haystack = `${call.plugin}.${call.method} ${callStatus(call)} ${call.code ?? ''} ${call.error ?? ''}`
    return haystack.toLowerCase().includes(needle)
  })
  return kept.reverse()
}

/** How long a call has waited, measured against the newest event time. */
export const pendingAge = (call: BridgeCall, latestAt: number): number =>
  Math.max(0, latestAt - call.at)

/** A pending call that has waited longer than `slowPendingMs` (strictly) as of the newest event. */
export function isSlowPending(
  call: BridgeCall,
  latestAt: number,
  slowPendingMs: number = DEFAULT_THRESHOLDS.slowPendingMs,
): boolean {
  return call.pending && pendingAge(call, latestAt) > slowPendingMs
}

/** Settled calls with a measured duration, longest first. */
export function slowestCalls(calls: readonly BridgeCall[], limit = 5): BridgeCall[] {
  return calls
    .filter(call => !call.pending && call.durationMs !== undefined)
    .sort((a, b) => (b.durationMs as number) - (a.durationMs as number))
    .slice(0, Math.max(0, limit))
}

export const bridgeErrorCount = (calls: readonly BridgeCall[]): number =>
  calls.filter(call => callStatus(call) === 'error').length

/** Validate the emit form: plugin, event name and optional JSON data. */
export function emitEventCommand(
  plugin: string,
  event: string,
  dataText: string,
): ParseResult<EmitPluginEventCommand> {
  const pluginName = plugin.trim()
  const eventName = event.trim()
  if (pluginName === '') {
    return { ok: false, message: 'Enter a plugin name.' }
  }
  if (eventName === '') {
    return { ok: false, message: 'Enter an event name.' }
  }
  const data = parseJsonValue(dataText)
  if (!data.ok) {
    return data
  }
  const command: EmitPluginEventCommand = {
    type: 'emitPluginEvent',
    plugin: pluginName,
    event: eventName,
  }
  return { ok: true, value: data.value === undefined ? command : { ...command, data: data.value } }
}
