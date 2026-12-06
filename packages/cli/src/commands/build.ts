import * as fs from 'fs'
import * as path from 'path'
import { gitTrackedFiles } from './doctor-config'
import { LOCK_FILE, lockIsStale } from '../plugins/lock'
import { syncProject, type SyncResult } from './sync'
import {
  buildPlatform,
  measureSummary,
  releaseSummary,
  type ExecutedCommand,
  type VendorCommandDeps,
} from './vendor'

export interface BuildOptions {
  device?: boolean
  dev?: boolean
  /** Produce the artifact a store accepts. */
  release?: boolean
  /** Build the measure variant: the production bundle with the recorder of docs/guide/performance.md. */
  measure?: boolean
  /** Environment for release credentials; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>
}

export interface BuildResult {
  synced: SyncResult[]
  executed: ExecutedCommand[]
  /** Lines about the release or measure artifact; empty unless `release` or `measure` was set. */
  summary: string[]
}

/**
 * A release build ships what the lock file of the plugins from other
 * packages records: it stops when the file would change, or when git does not
 * track it in a git repository, so a reviewer saw every addition.
 */
export function requireCurrentLock(projectDir: string): void {
  if (lockIsStale(projectDir)) {
    throw new Error(
      `${LOCK_FILE} does not record what the enabled plugins from other packages add. Run "wear sync", review the change, commit the file and build again.`,
    )
  }
  const tracked = gitTrackedFiles(projectDir)
  if (
    tracked !== undefined &&
    fs.existsSync(path.join(projectDir, LOCK_FILE)) &&
    !tracked.includes(LOCK_FILE)
  ) {
    throw new Error(`git does not track ${LOCK_FILE}. Commit it and build again.`)
  }
}

/**
 * `wear build`: sync the project, then run the vendor build. With `release`
 * the bundle is the production one and the build ends in a store artifact;
 * a development bundle or a development-device build cannot be one.
 */
export async function runBuild(
  projectDir: string,
  platform: string,
  options: BuildOptions,
  deps: VendorCommandDeps,
): Promise<BuildResult> {
  if (options.release && options.device) {
    throw new Error(
      '--release cannot be combined with --device: a release build is for the store, not a development install.',
    )
  }
  if (options.release && options.dev) {
    throw new Error(
      '--release cannot be combined with --dev: a store build must not carry developer-tools hooks.',
    )
  }
  if (options.measure && options.release) {
    throw new Error(
      '--measure cannot be combined with --release: a measure build is never a store artifact.',
    )
  }
  if (options.measure && options.dev) {
    throw new Error(
      '--measure cannot be combined with --dev: a measure build carries the production bundle.',
    )
  }
  if (options.release) requireCurrentLock(projectDir)
  const synced = syncProject(projectDir, platform, { dev: options.dev })
  const executed = await buildPlatform(projectDir, platform, deps, {
    device: options.device,
    release: options.release,
    measure: options.measure,
    env: options.env,
  })
  return {
    synced,
    executed,
    summary: options.release
      ? releaseSummary(projectDir, platform)
      : options.measure
        ? measureSummary(projectDir, platform)
        : [],
  }
}
