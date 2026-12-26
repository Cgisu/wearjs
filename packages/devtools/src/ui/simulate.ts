import { inject, shallowRef } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'

/** What another panel asks the Simulate panel to fill in. */
export type SimulateRequest =
  | { readonly kind: 'answer'; readonly plugin: string; readonly method: string }
  | {
      readonly kind: 'event'
      readonly plugin: string
      readonly event: string
      readonly data: unknown
    }

export interface SimulateLink {
  /** The latest request; the Simulate panel takes it and sets null. */
  readonly request: ShallowRef<SimulateRequest | null>
  /** Show the Simulate panel with a form filled in; absent where nothing can be sent. */
  show?(request: SimulateRequest): void
}

export const simulateKey: InjectionKey<SimulateLink> = Symbol('wear-devtools-simulate')

export const useSimulate = (): SimulateLink =>
  inject(simulateKey, () => ({ request: shallowRef(null) }), true)
