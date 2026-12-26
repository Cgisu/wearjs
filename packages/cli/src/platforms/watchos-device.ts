/**
 * Real Apple Watch targets, read from `xcrun devicectl list devices
 * --json-output -` (the JSON form is the stable one; the table is not).
 * Pairing and Developer Mode are prerequisites the CLI cannot perform, so
 * every failure here says what the developer has to do on the devices.
 */

/** The fields of one devicectl device that deploys depend on. */
export interface CoreDevice {
  /** CoreDevice identifier: what `devicectl device …` commands take. */
  id: string
  /** Hardware UDID: what an `xcodebuild -destination id=…` takes. */
  udid: string
  name: string
  platform: string
  physical: boolean
  paired: boolean
  /** A tunnel to the device is open right now. */
  connected: boolean
  developerMode: boolean
  /**
   * Whether devicectl knows the Developer Mode state. A watch that is asleep
   * or out of reach reports it as unknown, which is not the same as off.
   */
  developerModeKnown: boolean
  osVersion: string
  /** For a simulator: whether it is booted. */
  booted: boolean
  /** The hardware family devicectl reports ("iPhone", "iPad", "appleWatch"); empty when absent. */
  deviceType: string
}

interface DevicectlDevice {
  identifier?: string
  connectionProperties?: { pairingState?: string; tunnelState?: string }
  deviceProperties?: {
    name?: string
    developerModeStatus?: string
    osVersionNumber?: string
    bootState?: string
  }
  hardwareProperties?: { platform?: string; reality?: string; udid?: string; deviceType?: string }
}

/** Parse devicectl's JSON device list; unreadable input yields no devices. */
export function parseDevicectlDevices(json: string): CoreDevice[] {
  let parsed: { result?: { devices?: DevicectlDevice[] } }
  try {
    parsed = JSON.parse(json) as typeof parsed
  } catch {
    return []
  }
  return (parsed.result?.devices ?? []).map(device => ({
    id: device.identifier ?? '',
    udid: device.hardwareProperties?.udid ?? '',
    name: device.deviceProperties?.name ?? '',
    platform: device.hardwareProperties?.platform ?? '',
    physical: device.hardwareProperties?.reality === 'physical',
    paired: device.connectionProperties?.pairingState === 'paired',
    connected: device.connectionProperties?.tunnelState === 'connected',
    developerMode: device.deviceProperties?.developerModeStatus === 'enabled',
    developerModeKnown:
      device.deviceProperties?.developerModeStatus === 'enabled' ||
      device.deviceProperties?.developerModeStatus === 'disabled',
    osVersion: device.deviceProperties?.osVersionNumber ?? '',
    booted: device.deviceProperties?.bootState === 'booted',
    deviceType: device.hardwareProperties?.deviceType ?? '',
  }))
}

/** Arguments that make devicectl print only the JSON device list on stdout. */
export const DEVICECTL_LIST_ARGS = ['devicectl', 'list', 'devices', '--quiet', '--json-output', '-']

const PAIRING_HELP =
  'Pair it in Xcode: Product › Destination › Manage Devices… (⇧⌘2), then + › Pair Nearby Device…, ' +
  'with Developer Mode on in Settings › Privacy & Security on both the iPhone and the watch ' +
  '(https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device).'

// Names can differ in their whitespace (devicectl reports a non-breaking
// space in "Apple Watch"), so compare on normalized lowercase text.
const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()

// An identifier is compared whole, in either case; a device without one never matches.
const hasIdentifier = (device: CoreDevice, wanted: string): boolean =>
  [device.id, device.udid].some(id => id !== '' && id.toLowerCase() === wanted.toLowerCase())

/**
 * Choose the real watch to deploy to. `wanted` (from `--device <name or
 * identifier>`) is the whole CoreDevice identifier or hardware UDID of a
 * watch, and otherwise matches part of the device name; without it the first paired watch with
 * Developer Mode on is used, preferring one that is connected right now. A
 * watch whose Developer Mode state is unknown (asleep or out of reach) is
 * still tried: the build waits for it to connect.
 */
export function pickPhysicalWatch(devices: CoreDevice[], wanted?: string): CoreDevice {
  const watches = devices.filter(d => d.physical && d.platform === 'watchOS' && d.paired)
  if (watches.length === 0) {
    throw new Error(`No Apple Watch is paired with this Mac for development. ${PAIRING_HELP}`)
  }
  let named = watches
  if (wanted) {
    const identified = watches.filter(d => hasIdentifier(d, wanted))
    named =
      identified.length > 0
        ? identified
        : watches.filter(d => normalize(d.name).includes(normalize(wanted)))
  }
  if (named.length === 0) {
    throw new Error(
      `No paired Apple Watch matches "${wanted}". Paired: ${watches.map(d => `"${d.name}"`).join(', ')}.`,
    )
  }
  const usable = named.filter(d => d.developerMode || !d.developerModeKnown)
  if (usable.length === 0) {
    throw new Error(
      `Developer Mode is off on "${named[0].name}". On the watch: Settings › Privacy & Security › ` +
        'Developer Mode, turn it on, restart, then tap Turn On and enter the passcode — it only ' +
        'takes effect after that confirmation.',
    )
  }
  return (
    usable.find(d => d.connected && d.developerMode) ??
    usable.find(d => d.developerMode) ??
    usable[0]
  )
}

/**
 * The iPhone to install the container app on: a physical, paired iPhone with
 * Developer Mode on that is connected right now. Undefined when there is none,
 * because the watch run goes on without it. A device that reports no hardware
 * family counts as an iPhone when its platform is iOS.
 */
export function pickPhysicalPhone(devices: CoreDevice[]): CoreDevice | undefined {
  return devices.find(
    d =>
      d.physical &&
      d.platform === 'iOS' &&
      (d.deviceType === '' || d.deviceType === 'iPhone') &&
      d.paired &&
      d.developerMode &&
      d.connected,
  )
}

// What devicectl prints when the link to a device fails. The cause that the
// output names decides, never a CoreDevice error number alone.

// The connection did not come up: nothing was sent to the device.
const NOT_CONNECTED = [
  /kAMDRemoteConnectError/,
  /ControlChannelConnectionError/,
  /disconnected immediately after connecting/i,
  /failed to allocate RSD device/i,
  /could not allocate a resource/i,
  /connection to this device (?:could not be|has not been) established/i,
]
// It ended at some point, which may be after the device got what was sent.
const LOST_CONNECTION = [
  /\bNWError\b/,
  /connection reset by peer/i,
  /\bconnection (?:to the device )?(?:was )?(?:interrupted|invalidated|lost)\b/i,
  /the network timed out/i,
]

/** Whether a failed devicectl command says that it never connected to the device. */
export const isNotConnected = (output: string): boolean =>
  NOT_CONNECTED.some(pattern => pattern.test(output))

/** Whether a failed devicectl command says that the connection to the device was lost, or never came up. */
export const isLostConnection = (output: string): boolean =>
  isNotConnected(output) || LOST_CONNECTION.some(pattern => pattern.test(output))

/** Readiness wording for `wear devices`. */
export const describeWatch = (device: CoreDevice): string => {
  if (!device.physical) return device.booted ? 'booted' : 'shut down'
  if (!device.paired) return 'not paired'
  if (!device.developerModeKnown) return 'paired (wake and unlock it)'
  if (!device.developerMode) return 'developer mode off'
  return device.connected ? 'ready' : 'paired (wake and unlock it)'
}
