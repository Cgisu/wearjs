/**
 * Compile-time test: the form of the state slot that wearx declares for
 * itself (it imports nothing) stays the form that @wearjs/core owns. Each
 * side must accept a slot the other one made, down to the entries of its
 * collections. Never run nor shipped; checked by `pnpm typecheck`.
 */
import type { WearStateSlot } from '@wearjs/core'
import type { StateSlot } from '@wearjs/wearx'

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type EntryOf<C> = C extends Map<unknown, infer V> ? V : C extends Set<infer V> ? V : never

export const slotsAgree: Same<WearStateSlot, StateSlot> = true
export const keysAgree: Same<keyof WearStateSlot, keyof StateSlot> = true
export const versionsAgree: Same<WearStateSlot['v'], StateSlot['v']> = true
// The reads, the named sources, and the observers.
export const readsAgree: Same<
  EntryOf<NonNullable<WearStateSlot['r']>>,
  EntryOf<NonNullable<StateSlot['r']>>
> = true
export const sourcesAgree: Same<EntryOf<WearStateSlot['s']>, EntryOf<StateSlot['s']>> = true
export const observersAgree: Same<EntryOf<WearStateSlot['o']>, EntryOf<StateSlot['o']>> = true
