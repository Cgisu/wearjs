import { syncProject, type SyncResult } from './sync'
import {
  buildPlatform,
  releaseSummary,
  type ExecutedCommand,
  type VendorCommandDeps,
} from './vendor'

export interface BuildOptions {
  device?: boolean
  dev?: boolean
  /** Produce the artifact a store accepts. */
  release?: boolean
  /** Environment for release credentials; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>
}

export interface BuildResult {
  synced: SyncResult[]
  executed: ExecutedCommand[]
  /** Lines about the release artifact; empty unless `release` was set. */
  summary: string[]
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
  const synced = syncProject(projectDir, platform, { dev: options.dev })
  const executed = await buildPlatform(projectDir, platform, deps, {
    device: options.device,
    release: options.release,
    env: options.env,
  })
  return { synced, executed, summary: options.release ? releaseSummary(projectDir, platform) : [] }
}
