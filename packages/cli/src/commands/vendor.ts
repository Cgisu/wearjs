import * as fs from 'fs'
import * as path from 'path'
import { writeFileEnsuring } from '../fsutil'
import {
  CommandCapturer,
  CommandChecker,
  CommandRunner,
  StreamHandle,
  StreamSpawner,
} from '../exec'
import {
  allPlatforms,
  CommandSpec,
  DeviceListing,
  getPlatformDefinition,
  PlatformDefinition,
  TargetOptions,
} from '../platforms'
import { platformContext, platformDirFor } from './add'

export interface VendorCommandDeps {
  runner: CommandRunner
  checker: CommandChecker
  /** Used by `wear run` for device/simulator discovery. */
  capture: CommandCapturer
  /** Free space in GB at a path; defaults to the real disk. Injected by tests. */
  freeDiskGb?: (dir: string) => number
  /** Starts the commands a plan marks `stream` (a console that outlives the run). */
  spawnStream?: StreamSpawner
  /** The operating system the CLI runs on; defaults to `process.platform`. Injected by tests. */
  hostPlatform?: NodeJS.Platform
}

/** The error for a tool that is not on PATH, with where to get it. */
export const missingToolError = (definition: PlatformDefinition, command: string): Error => {
  const tool = definition.tools.find(t => t.command === command)
  return new Error(
    `"${command}" was not found on your PATH.` +
      (tool ? ` Install it: ${tool.hint}` : '') +
      ` See ${definition.docsUrl}`,
  )
}

/**
 * Stops a command for a platform whose tools exist only on other systems
 * (watchOS: Xcode, macOS only) before anything runs.
 */
export function requireHost(
  definition: PlatformDefinition,
  deps: Pick<VendorCommandDeps, 'hostPlatform'>,
): void {
  const host = deps.hostPlatform ?? process.platform
  if (definition.hosts && !definition.hosts.includes(host)) {
    throw new Error(
      `${definition.displayName} projects are built with Xcode, which runs on macOS only; this computer runs ${host}. ` +
        `"wear sync ${definition.name}" works here; build, run and open the project on a Mac.`,
    )
  }
}

/** Native builds of the shells need at least this much free disk. */
export const MIN_FREE_DISK_GB = 4

const realFreeDiskGb = (dir: string): number => {
  const stats = fs.statfsSync(dir)
  return (stats.bavail * stats.bsize) / 1024 ** 3
}

function checkDisk(dir: string, deps: VendorCommandDeps): void {
  const free = (deps.freeDiskGb ?? realFreeDiskGb)(dir)
  if (free < MIN_FREE_DISK_GB) {
    throw new Error(
      `Only ${free.toFixed(1)} GB free; a native build needs at least ${MIN_FREE_DISK_GB} GB. ` +
        'Free some disk space and rerun.',
    )
  }
}

export interface ExecutedCommand {
  command: string
  args: string[]
}

async function runSpecs(
  projectDir: string,
  definition: PlatformDefinition,
  specs: CommandSpec[],
  deps: VendorCommandDeps,
  { needsDisk = true }: { needsDisk?: boolean } = {},
): Promise<{ executed: ExecutedCommand[]; streams: StreamHandle[] }> {
  const platformDir = platformDirFor(projectDir, definition.name)
  if (!fs.existsSync(platformDir)) {
    throw new Error(
      `platforms/${definition.name} not found. Run "wear add ${definition.name}" first.`,
    )
  }

  if (needsDisk) {
    checkDisk(platformDir, deps)
  }
  const executed: ExecutedCommand[] = []
  const streams: StreamHandle[] = []
  for (const spec of specs) {
    const cwd = path.join(platformDir, spec.cwd ?? '')
    // A command written as a path (./gradlew) is a file of the project, run
    // from the command's directory; only bare names are looked up on PATH.
    const isPath = spec.command.includes('/')
    if (isPath && !fs.existsSync(path.resolve(cwd, spec.command))) {
      throw new Error(
        `"${spec.command}" was not found in platforms/${definition.name}. See ${definition.docsUrl}`,
      )
    }
    if (!isPath && !deps.checker(spec.command)) {
      throw missingToolError(definition, spec.command)
    }
    if (spec.write) {
      writeFileEnsuring(path.join(platformDir, spec.write.path), spec.write.content)
    }
    if (spec.stream) {
      if (!deps.spawnStream) {
        throw new Error(`"${spec.command}" needs a streaming runner, which was not provided.`)
      }
      streams.push(
        deps.spawnStream(spec.command, spec.args, { cwd, ...(spec.env ? { env: spec.env } : {}) }),
      )
      executed.push({ command: spec.command, args: spec.args })
      continue
    }
    const result = await deps.runner(spec.command, spec.args, {
      cwd,
      ...(spec.env ? { env: spec.env } : {}),
    })
    executed.push({ command: spec.command, args: spec.args })
    if (result.code !== 0) {
      throw new Error(
        `"${spec.command} ${spec.args.join(' ')}" failed with exit code ${result.code}`,
      )
    }
  }
  return { executed, streams }
}

/** Where a release build left its artifact, as lines for the user; empty without `--release`. */
export function releaseSummary(projectDir: string, name: string): string[] {
  const definition = getPlatformDefinition(name)
  const ctx = platformContext(projectDir, definition)
  return definition.releaseSummary?.(ctx) ?? []
}

/**
 * What a build of the project needs beyond the platform's tools, as lines for
 * the user. None when the platform or the project cannot be read: the build
 * itself reports that.
 */
export function buildNotes(projectDir: string, name: string): string[] {
  try {
    const definition = getPlatformDefinition(name)
    return definition.buildNotes?.(platformContext(projectDir, definition)) ?? []
  } catch {
    return []
  }
}

/** Where a measure build left its artifact and how to measure it, as lines for the user. */
export function measureSummary(projectDir: string, name: string): string[] {
  const definition = getPlatformDefinition(name)
  const ctx = platformContext(projectDir, definition)
  return definition.measureSummary?.(ctx) ?? []
}

/** Run the vendor build for one platform (xcodegen/xcodebuild, gradle). */
export async function buildPlatform(
  projectDir: string,
  name: string,
  deps: VendorCommandDeps,
  options: TargetOptions = {},
): Promise<ExecutedCommand[]> {
  const definition = getPlatformDefinition(name)
  requireHost(definition, deps)
  const ctx = platformContext(projectDir, definition)
  return (await runSpecs(projectDir, definition, definition.buildCommands(ctx, options), deps))
    .executed
}

/** Build, deploy, and launch on a simulator/emulator, or a real watch with `device`. */
export async function runPlatform(
  projectDir: string,
  name: string,
  deps: VendorCommandDeps,
  options: TargetOptions = {},
  /** With `launchOnly`, only the step that starts the app runs (a relaunch). */
  { launchOnly = false }: { launchOnly?: boolean } = {},
): Promise<{ executed: ExecutedCommand[]; notes: string[]; streams: StreamHandle[] }> {
  const definition = getPlatformDefinition(name)
  requireHost(definition, deps)
  const ctx = platformContext(projectDir, definition)
  // Device discovery runs the platform's tools too: a missing one gets the
  // same "install it" message as a build step, not a failed spawn.
  const capture: CommandCapturer = (command, args, captureOptions) =>
    deps.checker(command)
      ? deps.capture(command, args, captureOptions)
      : Promise.reject(missingToolError(definition, command))
  const planned = await definition.runCommands(ctx, { capture }, options)
  const specs = launchOnly ? planned.filter(spec => spec.launch) : planned
  const { executed, streams } = await runSpecs(projectDir, definition, specs, deps, {
    needsDisk: !launchOnly,
  })
  const planNotes = launchOnly ? [] : specs.flatMap(spec => (spec.note ? [spec.note] : []))
  return {
    executed,
    notes: [...(specs.length === 0 ? (definition.notes ?? []) : []), ...planNotes],
    streams,
  }
}

/** Open the platform project in the vendor IDE / file manager. */
export async function openPlatform(
  projectDir: string,
  name: string,
  deps: VendorCommandDeps,
  osPlatform: NodeJS.Platform = process.platform,
): Promise<ExecutedCommand[]> {
  const definition = getPlatformDefinition(name)
  requireHost(definition, { hostPlatform: osPlatform })
  const opener = osPlatform === 'darwin' ? 'open' : osPlatform === 'win32' ? 'explorer' : 'xdg-open'

  let specs: CommandSpec[]
  if (name === 'watchos') {
    const ctx = platformContext(projectDir, definition)
    const target = ctx.config.appName.replace(/[^a-zA-Z0-9]/g, '') || 'App'
    specs = [
      { command: 'xcodegen', args: ['generate'] },
      { command: opener, args: [`${target}.xcodeproj`] },
    ]
  } else if (name === 'wearos' && osPlatform === 'darwin') {
    specs = [{ command: 'open', args: ['-a', 'Android Studio', '.'] }]
  } else {
    specs = [{ command: opener, args: ['.'] }]
  }
  // Opening the IDE builds nothing, so a nearly full disk must not block it.
  return (await runSpecs(projectDir, definition, specs, deps, { needsDisk: false })).executed
}

/**
 * Development targets across platforms for `wear devices`. A platform whose
 * tools are missing contributes nothing rather than failing the listing.
 */
export async function listDevices(
  deps: Pick<VendorCommandDeps, 'capture'>,
): Promise<DeviceListing[]> {
  const listings: DeviceListing[] = []
  for (const platform of allPlatforms()) {
    try {
      listings.push(...(await platform.listDevices({ capture: deps.capture })))
    } catch {
      // The platform's tool is missing (spawn fails) or did not answer.
    }
  }
  return listings
}

/**
 * The device list as the JSON `wear devices --json` prints: an array of
 * objects with exactly `platform`, `name`, `kind`, `state` and `id`.
 */
export function formatDevicesJson(devices: DeviceListing[]): string {
  return JSON.stringify(
    devices.map(({ platform, name, kind, state, id }) => ({ platform, name, kind, state, id })),
  )
}

export interface DoctorCheck {
  platform: string
  command: string
  ok: boolean
  hint: string
}

export interface DoctorReport {
  node: { version: string; ok: boolean }
  checks: DoctorCheck[]
}

const MIN_NODE_MAJOR = 20

/** Verify the local toolchain for every supported platform. */
export function doctor(checker: CommandChecker, nodeVersion = process.version): DoctorReport {
  const major = Number(nodeVersion.replace(/^v/, '').split('.')[0])
  const checks: DoctorCheck[] = []
  for (const platform of allPlatforms()) {
    for (const tool of platform.tools) {
      checks.push({
        platform: platform.name,
        command: tool.command,
        ok: checker(tool.command),
        hint: tool.hint,
      })
    }
  }
  return {
    node: { version: nodeVersion, ok: major >= MIN_NODE_MAJOR },
    checks,
  }
}
