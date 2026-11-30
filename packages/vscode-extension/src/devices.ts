import { isPlatform, PLATFORMS } from './cli'
import type { Invocation, Platform, Target } from './cli'

/** Result of running a command as a child process (not a task). */
export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  /** Set when the process could not start, for example `ENOENT` when the CLI is missing. */
  error?: string
}

/** Runs a command line as a child process in a directory. Injected, so tests need no process. */
export type Runner = (invocation: Invocation, cwd: string) => Promise<RunResult>

export type DeviceList = { ok: true; devices: Target[] } | { ok: false; message: string }

const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? ''

const hasDeviceShape = (value: unknown): value is Target => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const device = value as Record<string, unknown>
  return (
    typeof device.platform === 'string' &&
    typeof device.name === 'string' &&
    (device.kind === 'physical' || device.kind === 'simulator') &&
    typeof device.state === 'string' &&
    typeof device.id === 'string'
  )
}

/**
 * Turn the outcome of `wear devices --json` into a list or one message. A
 * missing CLI, a non-zero exit (an older CLI rejects `--json`) and output that
 * is not the documented JSON array each yield a message, never an exception.
 */
export const parseDevices = (result: RunResult): DeviceList => {
  if (result.error !== undefined) {
    return {
      ok: false,
      message: `Could not start the wear CLI (${result.error}). Install @wearjs/cli in the project or set wearjs.cliCommand.`,
    }
  }
  if (result.code !== 0) {
    const detail = firstLine(result.stderr)
    return {
      ok: false,
      message: `wear devices exited with code ${String(result.code)}${detail ? `: ${detail}` : ''}`,
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    return { ok: false, message: 'wear devices printed output that is not valid JSON.' }
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, message: 'wear devices did not print a JSON array.' }
  }
  if (!parsed.every(hasDeviceShape)) {
    return { ok: false, message: 'wear devices printed entries in an unexpected shape.' }
  }
  // A platform this extension does not know (a newer CLI) is left out, not an error.
  return { ok: true, devices: (parsed as Target[]).filter(device => isPlatform(device.platform)) }
}

export interface DeviceGroup {
  platform: Platform
  devices: Target[]
}

/** Devices grouped by platform in the CLI's platform order; empty groups are omitted. */
export const groupDevices = (devices: readonly Target[]): DeviceGroup[] =>
  PLATFORMS.map(platform => ({
    platform,
    devices: devices.filter(device => device.platform === platform),
  })).filter(group => group.devices.length > 0)

export const isReady = (device: Pick<Target, 'state'>): boolean => device.state === 'ready'

/** The kind and readiness shown beside a device, for example `simulator · ready`. */
export const deviceDescription = (device: Target): string => `${device.kind} · ${device.state}`

export const deviceKey = (device: Pick<Target, 'platform' | 'id'>): string =>
  `${device.platform}:${device.id}`

/**
 * After a refresh, bring the stored selection up to date: the listed device
 * with the same platform and id replaces it; a device that is no longer listed
 * stays selected but is marked as not available.
 */
export const reconcileTarget = (
  target: Target | undefined,
  devices: readonly Target[],
): Target | undefined => {
  if (!target) {
    return undefined
  }
  const listed = devices.find(device => deviceKey(device) === deviceKey(target))
  return listed ?? { ...target, state: 'not available' }
}

export const loadDevices = async (
  runner: Runner,
  invocation: Invocation,
  cwd: string,
): Promise<DeviceList> => parseDevices(await runner(invocation, cwd))

export interface StatusText {
  text: string
  tooltip: string
  warning: boolean
}

/** Status bar text for the selected target: `platform · name`, flagged when not ready. */
export const statusText = (target: Target | undefined): StatusText => {
  if (!target) {
    return {
      text: '$(watch) wear: no target',
      tooltip: 'No target selected. Select a watch, simulator or emulator to run on.',
      warning: false,
    }
  }
  const label = `${target.platform} · ${target.name}`
  if (isReady(target)) {
    return {
      text: `$(watch) ${label}`,
      tooltip: `wear.js target: ${label} (${target.kind}, ready). Select another target.`,
      warning: false,
    }
  }
  return {
    text: `$(warning) ${label}`,
    tooltip: `wear.js target: ${label} is not ready (${target.state}). Select another target.`,
    warning: true,
  }
}
