import { inject } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'
import type { DevtoolsCommand } from '@wearjs/core/devtools'
import type { HostAdapter } from '../host'
import type { Session, SessionSnapshot, Thresholds } from '../model'

/** What every panel can reach: the session, its latest snapshot, the adapter and the command channel. */
export interface DevtoolsContext {
  session: Session
  adapter: HostAdapter
  snapshot: Readonly<ShallowRef<SessionSnapshot>>
  send(command: DevtoolsCommand): void
  /** The limits the Bridge and Performance panels measure against. */
  thresholds: Thresholds
}

export const contextKey: InjectionKey<DevtoolsContext> = Symbol('wear-devtools')

export function useDevtools(): DevtoolsContext {
  const context = inject(contextKey)
  if (!context) {
    throw new Error('Inspector panels must be mounted through mountDevtools')
  }
  return context
}
