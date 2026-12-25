// Which watch simulator the check runs on, from what
// `simctl list devices available --json` prints. Runs no command.

/** `[27, 2]` of `com.apple.CoreSimulator.SimRuntime.watchOS-27-2`. */
const versionOf = runtime => (/watchOS-([\d-]+)$/.exec(runtime)?.[1] ?? '').split('-').map(Number)

/** Newest first. */
const byVersion = (a, b) => {
  const [left, right] = [versionOf(a), versionOf(b)]
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (right[index] ?? 0) - (left[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/**
 * The watch simulators of the listing, as `{ udid, name, state, runtime }`,
 * those of the newest watchOS first.
 */
export function watchSimulators(listing) {
  return Object.entries(listing.devices)
    .filter(([runtime]) => runtime.includes('watchOS'))
    .sort(([a], [b]) => byVersion(a, b))
    .flatMap(([runtime, devices]) =>
      devices.map(device => ({ ...device, runtime: runtime.split('.').pop() })),
    )
}

/**
 * The simulator to run on: `wanted`, which must be in `watches`; without it
 * the booted watch, or else the first of `watches`. `wear run` and `wear dev`
 * pick a booted watch first, so no other one may be booted.
 */
export function selectSimulator(watches, wanted) {
  if (watches.length === 0) {
    throw new Error(
      'No watch simulator is available. Install a watchOS runtime and create a watch simulator in Xcode; "xcrun simctl list devices available" lists them.',
    )
  }
  const chosen =
    wanted === undefined
      ? (watches.find(device => device.state === 'Booted') ?? watches[0])
      : watches.find(device => device.udid === wanted)
  if (!chosen) {
    throw new Error(
      `"${wanted}" is not an available watchOS simulator. "xcrun simctl list devices available" lists ${watches
        .map(device => `${device.udid} (${device.name})`)
        .join(', ')}.`,
    )
  }
  const others = watches.filter(device => device !== chosen && device.state === 'Booted')
  if (others.length > 0) {
    throw new Error(
      `Another watch simulator is booted (${others.map(device => device.name).join(', ')}). The CLI uses a booted watch when one exists, so shut it down.`,
    )
  }
  return chosen
}
