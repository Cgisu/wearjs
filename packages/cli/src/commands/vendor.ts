import * as fs from 'fs'
import * as path from 'path'
import { CommandCapturer, CommandChecker, CommandRunner } from '../exec'
import { allPlatforms, CommandSpec, getPlatformDefinition, PlatformDefinition } from '../platforms'
import { platformContext, platformDirFor } from './add'

export interface VendorCommandDeps {
  runner: CommandRunner
  checker: CommandChecker
  /** Used by `wear run` for device/simulator discovery. */
  capture: CommandCapturer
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
): Promise<ExecutedCommand[]> {
  const platformDir = platformDirFor(projectDir, definition.name)
  if (!fs.existsSync(platformDir)) {
    throw new Error(
      `platforms/${definition.name} not found. Run "wear add ${definition.name}" first.`,
    )
  }

  const executed: ExecutedCommand[] = []
  for (const spec of specs) {
    if (!deps.checker(spec.command)) {
      const tool = definition.tools.find(t => t.command === spec.command)
      throw new Error(
        `"${spec.command}" was not found on your PATH.` +
          (tool ? ` Install it: ${tool.hint}` : '') +
          ` See ${definition.docsUrl}`,
      )
    }
    const cwd = path.join(platformDir, spec.cwd ?? '')
    const result = await deps.runner(spec.command, spec.args, { cwd })
    executed.push({ command: spec.command, args: spec.args })
    if (result.code !== 0) {
      throw new Error(
        `"${spec.command} ${spec.args.join(' ')}" failed with exit code ${result.code}`,
      )
    }
  }
  return executed
}

/** Run the vendor build for one platform (xcodegen/xcodebuild, gradle). */
export function buildPlatform(
  projectDir: string,
  name: string,
  deps: VendorCommandDeps,
): Promise<ExecutedCommand[]> {
  const definition = getPlatformDefinition(name)
  const ctx = platformContext(projectDir, definition)
  return runSpecs(projectDir, definition, definition.buildCommands(ctx), deps)
}

/** Build, deploy, and launch on a simulator/emulator for one platform. */
export async function runPlatform(
  projectDir: string,
  name: string,
  deps: VendorCommandDeps,
): Promise<{ executed: ExecutedCommand[]; notes: string[] }> {
  const definition = getPlatformDefinition(name)
  const ctx = platformContext(projectDir, definition)
  const specs = await definition.runCommands(ctx, { capture: deps.capture })
  const executed = await runSpecs(projectDir, definition, specs, deps)
  return { executed, notes: specs.length === 0 ? (definition.notes ?? []) : [] }
}

/** Open the platform project in the vendor IDE / file manager. */
export function openPlatform(
  projectDir: string,
  name: string,
  deps: VendorCommandDeps,
  osPlatform: NodeJS.Platform = process.platform,
): Promise<ExecutedCommand[]> {
  const definition = getPlatformDefinition(name)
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
  return runSpecs(projectDir, definition, specs, deps)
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
