import { inject } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'
import type { DevtoolsCommand } from '@wearjs/core/devtools'
import type { DisplayInstruction, HostAdapter } from '../host'
import type { SaveOptions, Session, SessionFileInfo, SessionSnapshot, Thresholds } from '../model'

/**
 * What the bar offers for session files. Each entry is present only where it
 * applies: Save with a host that writes files and a live session on show, Open
 * with a host that reads them, Close while a file is on show (and the host
 * shows more than that file). Save and Open resolve with a line to show, or
 * nothing.
 */
export interface SessionFiles {
  save?(options: SaveOptions): Promise<string | undefined>
  open?(): Promise<string | undefined>
  close?(): void
}

/** What every panel can reach: the session, its latest snapshot, the adapter and the command channel. */
export interface DevtoolsContext {
  session: Session
  adapter: HostAdapter
  snapshot: Readonly<ShallowRef<SessionSnapshot>>
  send(command: DevtoolsCommand): void
  /**
   * Instructions for the shell's development channel: present for a device
   * session reached through the dev server (the inspector's Dim).
   */
  instruct?(instruction: DisplayInstruction): void
  /** The limits the Bridge and Performance panels measure against. */
  thresholds: Thresholds
  files: SessionFiles
  /** The session file on show, read-only; absent for a session of a running app. */
  file?: SessionFileInfo
}

export const contextKey: InjectionKey<DevtoolsContext> = Symbol('wear-devtools')

export function useDevtools(): DevtoolsContext {
  const context = inject(contextKey)
  if (!context) {
    throw new Error('Inspector panels must be mounted through mountDevtools')
  }
  return context
}
