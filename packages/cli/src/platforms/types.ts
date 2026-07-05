import type { CommandCapturer } from '../exec'
import type { WearConfig } from '../config'

export type PlatformName = 'watchos' | 'wearos'

export const PLATFORM_NAMES: readonly PlatformName[] = ['watchos', 'wearos']

export interface PlatformContext {
  /** Root of the user's wear.js project. */
  projectDir: string
  /** Parsed wear.config.json. */
  config: WearConfig
  /** `<projectDir>/platforms/<name>` — the generated native project. */
  platformDir: string
}

export interface GeneratedFile {
  /** Path relative to the platform directory. */
  path: string
  /** Text for manifests/sources, Buffer for binary/vendored assets. */
  content: string | Buffer
}

export interface CommandSpec {
  command: string
  args: string[]
  /** Working directory relative to the platform directory ('' = platform dir). */
  cwd?: string
}

/** What a run plan may query before deciding which commands to execute. */
export interface RunQueryDeps {
  /** Run a command and capture stdout (device lists, simulator state). */
  capture: CommandCapturer
}

export interface ToolCheck {
  command: string
  /** Where the tool comes from, shown by `wear doctor`. */
  hint: string
}

export interface PlatformDefinition {
  name: PlatformName
  displayName: string
  /** Official vendor documentation shown in doctor/help output. */
  docsUrl: string
  /** Directory relative to the platform dir where the bundled app JS goes. */
  appAssetDir: string
  /** All files created by `wear add`. */
  generate(ctx: PlatformContext): GeneratedFile[]
  /** Manifest files re-written on every `wear sync`. */
  manifests(ctx: PlatformContext): GeneratedFile[]
  /** Vendor commands executed by `wear build`. */
  buildCommands(ctx: PlatformContext): CommandSpec[]
  /**
   * Vendor commands executed by `wear run`: build, then deploy to a
   * simulator/emulator/device and launch. Plans may query device state
   * through `deps.capture` and must throw a friendly error when no
   * target exists.
   */
  runCommands(ctx: PlatformContext, deps: RunQueryDeps): Promise<CommandSpec[]>
  /** Tools `wear doctor` verifies. */
  tools: ToolCheck[]
  /** Extra guidance printed after add/run. */
  notes?: string[]
}
