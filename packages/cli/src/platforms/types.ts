import type { CommandCapturer } from '../exec'
import type { WearConfig } from '../config'
import type { ResolvedPlugin } from '../plugins/resolved'

export type PlatformName = 'watchos' | 'wearos'

export const PLATFORM_NAMES: readonly PlatformName[] = ['watchos', 'wearos']

export interface PlatformContext {
  /** Root of the user's wear.js project. */
  projectDir: string
  /** Parsed wear.config.json. */
  config: WearConfig
  /** `<projectDir>/platforms/<name>` — the generated native project. */
  platformDir: string
  /**
   * The project's plugins, in the order of the built-in table; the generators
   * read every plugin's descriptor and files from here.
   */
  plugins: readonly ResolvedPlugin[]
}

export interface GeneratedFile {
  /** Path relative to the platform directory. */
  path: string
  /** Text for manifests/sources, Buffer for binary/vendored assets. */
  content: string | Buffer
  /**
   * Written once by `wear add` and never overwritten by `wear sync`, so the
   * user may edit it. Files without the flag are managed: `wear sync`
   * regenerates them.
   */
  scaffold?: boolean
  /**
   * A managed file that a vendor tool rewrites in a documented step (the
   * Gradle wrapper task writes its properties): `wear sync` restores it
   * without treating the difference as a hand edit.
   */
  toolRewrites?: boolean
}

export interface RetryPolicy {
  /** How many more times the command may run after its first failure. */
  times: number
  pauseMs: number
  /** Whether a failure with this output is one to try again; any other ends the run. */
  applies: (output: string) => boolean
  /** The line shown before retry number `retry`. */
  line: (retry: number) => string
  /** What to say when the last try failed too: what did not happen, and why. */
  gaveUp: string
}

/** The three stages of a run: the build, the copy to the device, the start. */
export type RunStage = 'build' | 'install' | 'start'

export interface CommandSpec {
  command: string
  args: string[]
  /** A file written, relative to the platform directory, just before the command runs. */
  write?: { path: string; content: string }
  /** Working directory relative to the platform directory ('' = platform dir). */
  cwd?: string
  /** Variables added to the command's environment. */
  env?: Record<string, string>
  /**
   * Text written to the command's standard input, which is then closed: for
   * a value that must not appear in the command's arguments, which other
   * processes can read.
   */
  input?: string
  /**
   * A command that runs for the whole session (a console that streams the
   * app's output). It is started, not awaited, and its handle is returned.
   */
  stream?: boolean
  /** The step that starts the app, so a relaunch can run it alone. */
  launch?: boolean
  /** Which stage of a run begins with this step. */
  stage?: RunStage
  /** A line shown to the user before the command runs. */
  announce?: string
  /** Run the command again after a failure that passes by itself or with the user's help. */
  retry?: RetryPolicy
  /** A line shown to the user after the run, for something the plan left out. */
  note?: string
}

/** What a run plan may query before deciding which commands to execute. */
export interface RunQueryDeps {
  /** Run a command and capture stdout (device lists, simulator state). */
  capture: CommandCapturer
}

/**
 * Target selection for `wear build` / `wear run`. Without `device` the
 * target is a simulator or emulator; with it, a real watch — `true` for the
 * first suitable one, or a string matched against the device name or identifier.
 */
export interface LaunchOptions {
  /** watchOS: variables the app reads from its process environment (development channel); `{}` elsewhere. */
  env: Record<string, string>
  /** Stream the app's standard output to the CLI; the launch step becomes a `stream` command. */
  console?: boolean
  /**
   * Wear OS: the development channel's settings, written as a file into the
   * app's private storage with `adb shell run-as` (a debuggable build only)
   * before the app starts; the app reads the file once and deletes it. The
   * activity is force-stopped first.
   */
  devChannel?: { server: string; token: string; client: string }
  /**
   * Wear OS, physical watch: a host port reached from the watch through
   * `adb reverse tcp:<port> tcp:<port>` (developer.android.com/tools/adb).
   */
  reversePort?: number
}

export interface TargetOptions {
  device?: boolean | string
  /** Pick the real watch with exactly this device identifier (as `wear devices` prints it; an adb serial on Wear OS). */
  deviceId?: string
  /** Start the app with these variables, from a development build (`wear dev --target`). */
  launch?: LaunchOptions
  /** `wear build --release`: the artifact a store accepts instead of a development build. */
  release?: boolean
  /** `wear build --measure`: the build that carries the recorder of docs/guide/performance.md. */
  measure?: boolean
  /** Environment read for release credentials; defaults to `process.env`. */
  env?: Readonly<Record<string, string | undefined>>
}

/** One development target, as listed by `wear devices`. */
export interface DeviceListing {
  platform: PlatformName
  name: string
  /** `physical` for a real watch, `simulator` for a simulator/emulator. */
  kind: 'physical' | 'simulator'
  /** Human-readable readiness, e.g. `ready`, `developer mode off`. */
  state: string
  id: string
}

export interface ToolCheck {
  command: string
  /** Where the tool comes from, shown by `wear doctor`. */
  hint: string
}

export interface PlatformDefinition {
  name: PlatformName
  displayName: string
  /** Operating systems the vendor tools run on; absent means any. `wear sync` works on every one. */
  hosts?: NodeJS.Platform[]
  /** Official vendor documentation shown in doctor/help output. */
  docsUrl: string
  /** Directory relative to the platform dir where the bundled app JS goes. */
  appAssetDir: string
  /** All files of the shell: created by `wear add`, kept current by `wear sync`. */
  generate(ctx: PlatformContext): GeneratedFile[]
  /** Vendor commands executed by `wear build`. */
  buildCommands(ctx: PlatformContext, options?: TargetOptions): CommandSpec[]
  /**
   * Vendor commands executed by `wear run`: build, then deploy to a
   * simulator/emulator/device and launch. Plans may query device state
   * through `deps.capture` and must throw a friendly error when no
   * target exists.
   */
  runCommands(
    ctx: PlatformContext,
    deps: RunQueryDeps,
    options?: TargetOptions,
  ): Promise<CommandSpec[]>
  /** Where a release build left its artifact and what to do with it, one line each. */
  releaseSummary?(ctx: PlatformContext): string[]
  /** Where a measure build left its artifact and how to measure it, one line each. */
  measureSummary?(ctx: PlatformContext): string[]
  /** Development targets for `wear devices`; empty when the tools are missing. */
  listDevices(deps: RunQueryDeps): Promise<DeviceListing[]>
  /** Tools `wear doctor` verifies. */
  tools: ToolCheck[]
  /** Extra guidance printed after add/run. */
  notes?: string[]
}
