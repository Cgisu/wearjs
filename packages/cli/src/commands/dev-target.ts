import * as fs from 'fs'
import { randomBytes } from 'crypto'
import * as os from 'os'
import * as path from 'path'
import { WEAR_VERSIONS } from '@wearjs/core'
import { createLineSplitter } from '../exec'
import type { StreamHandle, StreamSpawner } from '../exec'
import { getPlatformDefinition, PLATFORM_NAMES } from '../platforms'
import { SHELL_FINGERPRINT } from '../platforms/shell-fingerprint'
import type { TargetOptions } from '../platforms'
import {
  BUNDLE_DIR,
  COMMAND_NOTIFICATION,
  COMMANDS_DIR,
  CONSOLE_EVENTS_PREFIX,
  CONSOLE_READY_PREFIX,
  DEV_ENV,
} from '../platforms/watchos-devchannel'
import { parseAdbDevices, pickWearTarget, wearosApplicationId } from '../platforms/wearos'
import {
  DEVICECTL_LIST_ARGS,
  isLostConnection,
  isNotConnected,
  parseDevicectlDevices,
  pickPhysicalWatch,
} from '../platforms/watchos-device'
import type { CoreDevice } from '../platforms/watchos-device'
import { requireTeamId, watchAppBundleId } from '../platforms/watchos'
import { platformContext, platformDirFor } from './add'
import { startDevServer } from './dev'
import type { DeviceBuild, DevServer, DevServerOptions } from './dev'
import { trackRun } from './dev-run'
import type { RunTracker, TargetKind } from './dev-run'
import { EMULATOR_HOST, isChannelItem, reloadInstruction } from './dev-sessions'
import type { HelloInfo, SessionRegistry } from './dev-sessions'
import { syncProject } from './sync'
import { AppNotInstalledError, missingToolError, requireHost, runPlatform } from './vendor'
import type { VendorCommandDeps } from './vendor'

/*
 * `wear dev --target <platform>`: the dev server plus a development build of
 * the app on a simulator or a watch, connected to the server's device
 * sessions.
 *
 * A watch simulator shares the Mac's loopback, so the app talks to the relay
 * over HTTP itself. A physical watch cannot reach the Mac over the network
 * (measured: a WebSocket fails at once, plain HTTP to the LAN address times
 * out), so it uses the console transport and this process speaks for it:
 * events arrive on the app's standard output (`devicectl … --console`) and
 * commands go in as files copied into the app's data container.
 *
 * On Wear OS the app is always its own client of the relay. An emulator
 * reaches the host's loopback as 10.0.2.2
 * (developer.android.com/studio/run/emulator-networking); a physical watch
 * reaches a host port after `adb reverse tcp:<port> tcp:<port>`, as
 * 127.0.0.1:<port> (developer.android.com/tools/adb, port forwarding). The CLI
 * writes the address, token and client id into a file in the app's private
 * storage (`adb shell run-as`, debuggable builds only), launches the app, which
 * reads the file once, and streams its log.
 *
 * Saving a source file reloads the running app without a rebuild: the dev
 * server rebuilds the device bundle and tells the app's channel to load it.
 * Over HTTP the app fetches the bundle itself. On the console transport this
 * process copies the bundle into the app's data container with devicectl and
 * only then sends the instruction as a command file; devicectl and the file
 * are the only way in, because the watch cannot reach the Mac (measured). A
 * watch app is suspended while the display is off, so a reload sent then takes
 * effect when the app is active again.
 */

const COMMAND_WAIT_MS = 25_000
const ENV = DEV_ENV

/** One thing the app printed, as the console parser understands it. */
export type ConsoleMessage =
  | { kind: 'events'; events: unknown[] }
  | { kind: 'ready'; clientId: string; shell?: string }
  | { kind: 'log'; text: string }
  | { kind: 'malformed'; reason: string }

/** Terminal-safe text: control characters (escape sequences) are removed. */
const printable = (text: string): string => {
  let cleaned = ''
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (char === '\t' || (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f))) {
      cleaned += char
    }
  }
  return cleaned
}

/**
 * Classify one line of the app's output. Channel lines start with
 * `@@wear-devtools ` (a JSON array of events) or `@@wear-devtools-ready `
 * (the client id, then the shell fingerprint of the build); anything else is
 * the app's own log output. A second field that is not a fingerprint is left
 * out, and the app then counts as built from another native project.
 */
export function parseConsoleLine(line: string): ConsoleMessage {
  if (line.startsWith(CONSOLE_READY_PREFIX)) {
    const [clientId = '', shell] = line.slice(CONSOLE_READY_PREFIX.length).trim().split(/\s+/)
    if (clientId.length === 0) {
      return { kind: 'malformed', reason: 'the ready line has no client id' }
    }
    return shell !== undefined && SHELL_FINGERPRINT.test(shell)
      ? { kind: 'ready', clientId, shell }
      : { kind: 'ready', clientId }
  }
  if (line.startsWith(CONSOLE_EVENTS_PREFIX)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line.slice(CONSOLE_EVENTS_PREFIX.length))
    } catch {
      return { kind: 'malformed', reason: 'the events are not valid JSON' }
    }
    return Array.isArray(parsed)
      ? { kind: 'events', events: parsed }
      : { kind: 'malformed', reason: 'the events are not a JSON array' }
  }
  return { kind: 'log', text: printable(line) }
}

export interface ConsoleParser {
  push(chunk: Buffer | string): ConsoleMessage[]
  flush(): ConsoleMessage[]
}

/** Output bytes in, messages out: line splitting (any chunking, CR LF, long lines) plus `parseConsoleLine`. */
export function createConsoleParser(maxLine?: number): ConsoleParser {
  const splitter = createLineSplitter(maxLine)
  return {
    push: chunk => splitter.push(chunk).map(parseConsoleLine),
    flush: () => splitter.flush().map(parseConsoleLine),
  }
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

interface ProxyOptions {
  registry: SessionRegistry
  hello: HelloInfo
  /** Carry one JSON array of commands to the app. Rejects when it could not. */
  deliver: (json: string) => Promise<void>
  /** Put a device build where the app loads it from. Rejects when it could not. */
  copyBundle: (build: DeviceBuild) => Promise<void>
  /**
   * Whether a reload must not go to the session, given the shell fingerprint
   * of the app's ready line (`DevServer.refuseReload`, which reports a refusal).
   */
  refuseReload: (sessionId: string, shell: string | undefined) => boolean
  /**
   * The newest build the app may not have: the current device build when a
   * build after the first exists or it is a recording form (`--record`),
   * otherwise undefined. A process that starts (a launch or a relaunch)
   * begins with the bundle it was built with.
   */
  newest: () => DeviceBuild | undefined
  /** The app that was started reported ready, as this session. */
  onReady: (sessionId: string) => void
  /** The app's console ended by itself: the app stopped or the watch is gone. */
  onEnd: () => void
  out: (line: string) => void
}

/**
 * Speaks for a device that only has the console transport: registers its
 * session with the relay, feeds the events the app prints into it, and sends
 * the commands the tools queue once the app said it is ready.
 */
class ConsoleProxy {
  private sessionId = ''
  private handle: StreamHandle | undefined
  private ready = false
  private malformedReported = false
  private queue: unknown[] = []
  private chain: Promise<void> = Promise.resolve()
  private stopped = false
  private looping = false
  private readySeen = false
  /** The shell fingerprint of the app's latest ready line. */
  private shell: string | undefined
  /** The newest build the server announced; an older one is never sent after it. */
  private latest: DeviceBuild | undefined
  private readonly abort = new AbortController()

  constructor(private readonly options: ProxyOptions) {}

  /** Follow a (re)started console process; the previous one, if any, is ended. */
  attach(handle: StreamHandle): void {
    this.detach()
    this.handle = handle
    this.ready = false
    this.readySeen = false
    this.shell = undefined
    this.malformedReported = false
    this.queue = []
    this.sessionId = this.options.registry.hello(this.helloInfo()).id
    handle.onLine(line => {
      if (this.handle === handle) {
        this.line(line)
      }
    })
    handle.onExit(exit => {
      if (this.handle !== handle) {
        return
      }
      this.handle = undefined
      this.ready = false
      const reason = exit.error
        ? `could not be started: ${exit.error.message}`
        : exit.code === null
          ? 'was stopped'
          : `exited with code ${exit.code}`
      this.options.out(
        `the app's console ${reason}; the dev server keeps running. Type r then Enter to relaunch the app.`,
      )
      this.options.onEnd()
    })
    if (!this.looping) {
      void this.loop()
    }
  }

  private helloInfo(): HelloInfo {
    return { ...this.options.hello, transport: 'console' }
  }

  /**
   * The server built a newer device bundle: copy it into the app's data
   * container, then send the instruction that names it. The copy comes first,
   * so the app never looks for a file that is not there yet; a failed copy
   * sends nothing. Builds are handled in order and one that a newer build
   * replaced is skipped.
   */
  reload(build: DeviceBuild): void {
    this.latest = build
    // Before the app is ready the build is pushed at its first ready line.
    if (this.ready) {
      this.pushBuild(build)
    }
  }

  private pushBuild(build: DeviceBuild): void {
    this.chain = this.chain.then(async () => {
      if (this.latest !== build || !this.ready) {
        return
      }
      // An app built from another native project keeps its script: nothing is copied.
      if (this.options.refuseReload(this.sessionId, this.shell)) {
        return
      }
      try {
        await this.options.copyBundle(build)
      } catch (error) {
        this.options.out(
          `could not copy device build ${build.id} to the watch: ${error instanceof Error ? error.message : String(error)}; the app keeps running its current script`,
        )
        return
      }
      // A newer build may have arrived during the copy; it sends its own.
      if (this.latest !== build || !this.ready) {
        return
      }
      this.queue = this.queue.filter(
        item =>
          !(
            typeof item === 'object' &&
            item !== null &&
            (item as { channel?: unknown }).channel === 'reload'
          ),
      )
      this.queue.push(reloadInstruction(build))
      this.options.out(
        `device build ${build.id} (${(build.bytes / 1024).toFixed(1)} kB): copied to the watch, reload queued; it takes effect when the app is active`,
      )
      this.flush()
    })
    this.chain = this.chain.catch(() => undefined)
  }

  /** End the console process without announcing it. */
  detach(): void {
    const handle = this.handle
    this.handle = undefined
    this.ready = false
    handle?.kill()
  }

  stop(): void {
    this.stopped = true
    this.abort.abort()
    this.detach()
  }

  private line(line: string): void {
    const message = parseConsoleLine(line)
    switch (message.kind) {
      case 'log':
        this.options.out(`[app] ${message.text}`)
        return
      case 'ready': {
        if (this.readySeen) {
          // A second ready line from the same process: the app restarted its
          // script. Say hello again for it, which clears the session's buffer
          // so the tools start over, and drop commands meant for the old script.
          this.sessionId = this.options.registry.hello(this.helloInfo()).id
          this.queue = this.queue.filter(isChannelItem)
        }
        this.shell = message.shell
        const firstReady = !this.readySeen
        this.readySeen = true
        this.ready = true
        if (firstReady) {
          this.options.onReady(this.sessionId)
          // A new process runs the bundle it was built with: bring it up to date.
          const newest = this.options.newest()
          if (newest) {
            this.latest = newest
            this.pushBuild(newest)
          }
        }
        this.flush()
        return
      }
      case 'malformed':
        if (!this.malformedReported) {
          this.malformedReported = true
          this.options.out(`skipped a malformed developer-tools line: ${message.reason}`)
        }
        return
      case 'events': {
        const { registry } = this.options
        if (registry.pushEvents(this.sessionId, message.events) === undefined) {
          // The session was removed (for example after a long silence): register again.
          this.sessionId = registry.hello(this.helloInfo()).id
          registry.pushEvents(this.sessionId, message.events)
        }
      }
    }
  }

  /** Commands the tools queue, taken as a long poll so the session counts as alive. */
  private async loop(): Promise<void> {
    this.looping = true
    const { registry } = this.options
    while (!this.stopped) {
      const started = Date.now()
      const commands = await registry.takeCommands(
        this.sessionId,
        COMMAND_WAIT_MS,
        this.abort.signal,
      )
      if (this.stopped) {
        break
      }
      if (commands === null) {
        this.sessionId = registry.hello(this.helloInfo()).id
        continue
      }
      this.queue.push(...commands)
      this.flush()
      if (commands.length === 0 && Date.now() - started < 50) {
        await sleep(250)
      }
    }
    this.looping = false
  }

  private flush(): void {
    if (!this.ready || this.queue.length === 0) {
      return
    }
    const batch = JSON.stringify(this.queue.splice(0))
    this.chain = this.chain
      .then(() => this.options.deliver(batch))
      .catch((error: unknown) => {
        this.options.out(
          `could not send commands to the app: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
  }
}

export interface DevTargetOptions {
  /** `watchos` or `wearos`. */
  target: string
  /** A real watch: `true` for the first suitable one, or a name or identifier (Wear OS: an adb serial). */
  device?: boolean | string
  server?: DevServerOptions
}

export interface DevTargetDeps extends VendorCommandDeps {
  spawnStream: StreamSpawner
  /** Replaceable in tests. */
  startServer?: typeof startDevServer
  sync?: typeof syncProject
  newClientId?: () => string
  log?: (line: string) => void
  /** Where command files are staged before they are copied to the watch. */
  tmpDir?: string
}

export interface DevTargetSession {
  server: DevServer
  /** The id the app presents to the relay; it stays the same across relaunches. */
  clientId: string
  /** Start the app again (not a rebuild), keeping the session. */
  relaunch(): Promise<void>
  /** Stop the console process and close the server. */
  close(): Promise<void>
}

/** Say why a target cannot be used, before anything is built. */
function checkTarget(projectDir: string, options: DevTargetOptions): void {
  if (options.target !== 'watchos' && options.target !== 'wearos') {
    throw new Error(`Unknown target "${options.target}". Use one of: ${PLATFORM_NAMES.join(', ')}.`)
  }
  if (!fs.existsSync(platformDirFor(projectDir, options.target))) {
    throw new Error(
      `platforms/${options.target} not found. Run "wear add ${options.target}" before "wear dev --target ${options.target}".`,
    )
  }
  if (options.target === 'watchos' && options.device) {
    requireTeamId(
      platformContext(projectDir, getPlatformDefinition('watchos')),
      'wear dev --target watchos --device',
    )
  }
}

async function findWatch(options: DevTargetOptions, deps: DevTargetDeps): Promise<CoreDevice> {
  const listed = await deps.capture('xcrun', DEVICECTL_LIST_ARGS)
  if (listed.code !== 0) {
    throw new Error('"xcrun devicectl list devices" failed — is Xcode 15 or later installed?')
  }
  return pickPhysicalWatch(
    parseDevicectlDevices(listed.stdout),
    typeof options.device === 'string' ? options.device : undefined,
  )
}

/**
 * Start the dev server, then build, install and launch a development build
 * of the app, connected to the server's device sessions. A failed step closes
 * the server and rejects with the tool's message.
 */
export async function startDevTarget(
  projectDir: string,
  options: DevTargetOptions,
  deps: DevTargetDeps,
): Promise<DevTargetSession> {
  const out = deps.log ?? ((line: string) => console.log(line))
  checkTarget(projectDir, options)
  if (options.target === 'wearos') {
    return startWearosTarget(projectDir, options, deps, out)
  }
  const definition = getPlatformDefinition('watchos')
  // Before devicectl is asked for a watch: Xcode and its tools are macOS only.
  requireHost(definition, deps)
  if (options.device && !deps.checker('xcrun')) {
    throw missingToolError(definition, 'xcrun')
  }
  const ctx = platformContext(projectDir, definition)
  const watch = options.device ? await findWatch(options, deps) : undefined
  const clientId = (deps.newClientId ?? (() => `dev-${randomBytes(6).toString('hex')}`))()

  let relaunch = async (): Promise<void> => undefined
  const server = await (deps.startServer ?? startDevServer)(projectDir, {
    ...options.server,
    deviceBundle: true,
    relaunch: () => relaunch(),
    log: out,
  })
  const kind = watch ? 'watch' : 'simulator'
  const progress = trackRun(kind, state => server.setTarget(state))
  let unsubscribe: (() => void) | undefined
  let unfollow: (() => void) | undefined
  try {
    progress.stage('build')
    out('bundling the app with developer tools on')
    for (const result of (deps.sync ?? syncProject)(projectDir, 'watchos', { dev: true })) {
      out(`${result.platform}: synced app.js (${(result.bundleBytes / 1024).toFixed(1)} kB)`)
    }
    const targetOptions: TargetOptions = watch
      ? {
          device: watch.name,
          deviceId: watch.id,
          launch: {
            env: { [ENV.transport]: 'console', [ENV.client]: clientId },
            console: true,
          },
        }
      : {
          launch: {
            env: {
              [ENV.transport]: 'http',
              [ENV.server]: `http://127.0.0.1:${server.port}`,
              [ENV.token]: server.deviceToken,
              [ENV.client]: clientId,
            },
          },
        }

    // The app is built from the source as it is now: that is build `baseline`.
    const baseline = server.deviceBundles.current()?.id
    const proxy = watch
      ? new ConsoleProxy({
          registry: server.sessions,
          hello: {
            clientId,
            platform: 'watchos',
            appId: watchAppBundleId(ctx),
            name: watch.name,
            protocolVersion: WEAR_VERSIONS.devtools,
          },
          deliver: makeDelivery(deps, watch.id, watchAppBundleId(ctx)),
          copyBundle: makeBundleCopy(deps, watch.id, watchAppBundleId(ctx)),
          refuseReload: (sessionId, shell) => server.refuseReload(sessionId, shell),
          // The recording form of the first build is not the built-in bundle.
          newest: () => {
            const current = server.deviceBundles.current()
            return current && (current.id !== baseline || current.recording === true)
              ? current
              : undefined
          },
          onReady: progress.live,
          onEnd: () =>
            progress.stopped(
              'start',
              'The app on the watch ended, or the connection to the watch dropped.',
            ),
          out,
        })
      : undefined
    if (proxy) {
      unsubscribe = server.deviceBundles.subscribe(build => proxy.reload(build))
    } else {
      unfollow = progress.followSessions(server.sessions, 'watchos')
    }

    const runDeps: DevTargetDeps = { ...deps, log: out, onStage: progress.stage }
    const starter = appStarter({
      kind,
      progress,
      out,
      run: async part => {
        const { streams } = await runPlatform(projectDir, 'watchos', runDeps, targetOptions, part)
        if (proxy && streams[0]) {
          proxy.attach(streams[0])
        }
        out(
          watch
            ? `watchos app started on "${watch.name}"; it appears as a device session once it reports ready`
            : 'watchos app started on the simulator; it appears as a device session in the dev page',
        )
        out('Type r then Enter to relaunch the app, Ctrl+C to stop.')
      },
      start: async () => {
        proxy?.detach()
        const next = await runPlatform(projectDir, 'watchos', runDeps, targetOptions, {
          launchOnly: true,
        })
        if (proxy && next.streams[0]) {
          proxy.attach(next.streams[0])
        }
      },
    })
    await starter.first()
    relaunch = starter.relaunch

    return {
      server,
      clientId,
      relaunch,
      async close() {
        unsubscribe?.()
        unfollow?.()
        proxy?.stop()
        await server.close()
      },
    }
  } catch (error) {
    unsubscribe?.()
    unfollow?.()
    await server.close()
    throw error
  }
}

interface AppStarterOptions {
  kind: TargetKind
  progress: RunTracker
  out: (line: string) => void
  /** Builds, installs and starts the app; with `fromInstall`, without the build. */
  run: (part: { fromInstall?: boolean }) => Promise<void>
  /** Starts the installed app again. */
  start: () => Promise<void>
}

/**
 * The first run and the relaunches of the app. An app that was built and could
 * not be installed leaves the server running, whatever the reason: a relaunch
 * installs it again, without a build. Any other failure is thrown; one of a
 * relaunch is also shown in the page.
 */
function appStarter({ kind, progress, out, run, start }: AppStarterOptions): {
  first: () => Promise<void>
  relaunch: () => Promise<void>
} {
  let installed = false
  let installing: Promise<void> | undefined
  const attempt = async (part: { fromInstall?: boolean }): Promise<void> => {
    try {
      await run(part)
      installed = true
    } catch (error) {
      if (!(error instanceof AppNotInstalledError)) {
        throw error
      }
      progress.stopped('install', error.connectionLost ? undefined : error.reason)
      out(
        error.connectionLost
          ? `${error.reason} The dev server keeps running. Unlock the watch, keep its screen on, ` +
              'then type r then Enter to install it again, or Ctrl+C to stop.'
          : `${error.message}. The app was built and is not installed on the ${kind}. The dev server keeps running. ` +
              'Type r then Enter to install it again, or Ctrl+C to stop.',
      )
    }
  }
  return {
    first: () => attempt({}),
    relaunch: async () => {
      try {
        // At once, so that a second request finds the first one on its way.
        progress.stage(installed ? 'start' : 'install')
        if (!installed) {
          // One install at a time, however often it is asked for.
          installing ??= attempt({ fromInstall: true }).finally(() => {
            installing = undefined
          })
          await installing
          return
        }
        out('relaunching the app')
        await start()
      } catch (error) {
        progress.stopped('start', error instanceof Error ? error.message : String(error))
        throw error
      }
    },
  }
}

/** Tries of one command to the watch while its connection drops, and the wait between them. */
const SEND_TRIES = 3
const SEND_WAIT_MS = 1000

/** Run a devicectl command, again while `again` reads its failure as one to repeat. */
async function sendToWatch(
  deps: DevTargetDeps,
  args: string[],
  again: (output: string) => boolean,
): Promise<void> {
  for (let tries = 1; ; tries++) {
    const { code, stdout, stderr = '' } = await deps.capture('xcrun', args, { captureErrors: true })
    if (code === 0) {
      return
    }
    if (tries === SEND_TRIES || !again(`${stdout}\n${stderr}`)) {
      throw new Error(`"${args.slice(0, 4).join(' ')}" failed with exit code ${code}`)
    }
    await (deps.sleep ?? sleep)(SEND_WAIT_MS)
  }
}

/** Tells the app that a file arrived. It also looks for files when it becomes active, so a failure is not reported. */
const notifyApp = (deps: DevTargetDeps, deviceId: string): Promise<void> =>
  sendToWatch(
    deps,
    [
      'devicectl',
      'device',
      'notification',
      'post',
      '--device',
      deviceId,
      '--name',
      COMMAND_NOTIFICATION,
    ],
    isLostConnection,
  ).catch(() => undefined)

/**
 * A device build reaches a physical watch as a file in the app's data
 * container, `Documents/wear-dev/bundle/<id>.js`, copied with devicectl. The
 * instruction that names it follows as a command file once this resolves.
 */
function makeBundleCopy(
  deps: DevTargetDeps,
  deviceId: string,
  bundleId: string,
): (build: DeviceBuild) => Promise<void> {
  return async build => {
    const staging = fs.mkdtempSync(path.join(deps.tmpDir ?? os.tmpdir(), 'wear-dev-'))
    try {
      const source = path.join(staging, `${build.id}.js`)
      fs.writeFileSync(source, build.code)
      await sendToWatch(
        deps,
        [
          'devicectl',
          'device',
          'copy',
          'to',
          '--device',
          deviceId,
          '--source',
          source,
          '--destination',
          `Documents/${BUNDLE_DIR}/${build.id}.js`,
          '--domain-type',
          'appDataContainer',
          '--domain-identifier',
          bundleId,
        ],
        isLostConnection,
      )
    } finally {
      fs.rmSync(staging, { recursive: true, force: true })
    }
  }
}

/**
 * Commands reach a physical watch as a file in the app's data container,
 * copied with devicectl, followed by a Darwin notification so the app looks at
 * once; the app polls as well, so a notification that is not delivered only
 * delays the commands.
 */
function makeDelivery(
  deps: DevTargetDeps,
  deviceId: string,
  bundleId: string,
): (json: string) => Promise<void> {
  let sequence = 0
  return async json => {
    const name = `${String(++sequence).padStart(10, '0')}.json`
    const staging = fs.mkdtempSync(path.join(deps.tmpDir ?? os.tmpdir(), 'wear-dev-'))
    try {
      const source = path.join(staging, name)
      fs.writeFileSync(source, json)
      // The app runs and deletes a command file, so a copy that may have arrived is not sent again.
      await sendToWatch(
        deps,
        [
          'devicectl',
          'device',
          'copy',
          'to',
          '--device',
          deviceId,
          '--source',
          source,
          '--destination',
          `Documents/${COMMANDS_DIR}/${name}`,
          '--domain-type',
          'appDataContainer',
          '--domain-identifier',
          bundleId,
        ],
        isNotConnected,
      )
      await notifyApp(deps, deviceId)
    } finally {
      fs.rmSync(staging, { recursive: true, force: true })
    }
  }
}

/** Attempts to find the app's process after a launch, and the wait between them. */
const PID_ATTEMPTS = 6
const PID_WAIT_MS = 300

/**
 * Wear OS: the dev server, then a debug build launched on one adb device after
 * the channel settings were written into its private storage. The app registers itself with the
 * relay, so the CLI keeps no proxy: it streams the app's log, keeps the
 * `adb reverse` rule a physical watch needs, and removes that rule on close.
 */
async function startWearosTarget(
  projectDir: string,
  options: DevTargetOptions,
  deps: DevTargetDeps,
  out: (line: string) => void,
): Promise<DevTargetSession> {
  const definition = getPlatformDefinition('wearos')
  const ctx = platformContext(projectDir, definition)
  const applicationId = wearosApplicationId(ctx)
  if (!deps.checker('adb')) {
    const tool = definition.tools.find(item => item.command === 'adb')
    throw new Error(`"adb" was not found on your PATH. Install it: ${tool?.hint ?? ''}`)
  }
  const listed = await deps.capture('adb', ['devices', '-l'])
  if (listed.code !== 0) {
    throw new Error('"adb devices -l" failed — is the Android SDK platform-tools installed?')
  }
  const device = pickWearTarget(parseAdbDevices(listed.stdout), options.device)
  const serial = device.serial
  const clientId = (deps.newClientId ?? (() => `dev-${randomBytes(6).toString('hex')}`))()

  let relaunch = async (): Promise<void> => undefined
  const server = await (deps.startServer ?? startDevServer)(projectDir, {
    ...options.server,
    deviceBundle: true,
    relaunch: () => relaunch(),
    log: out,
  })
  const kind = device.physical ? 'watch' : 'emulator'
  const progress = trackRun(kind, state => server.setTarget(state))
  const unfollow = progress.followSessions(server.sessions, 'wearos')
  let logs: StreamHandle | undefined
  let reverseAdded = false
  const closeLogs = (): void => {
    const handle = logs
    logs = undefined
    handle?.kill()
  }
  const removeReverse = async (): Promise<void> => {
    if (reverseAdded) {
      reverseAdded = false
      await deps
        .capture('adb', ['-s', serial, 'reverse', '--remove', `tcp:${server.port}`])
        .catch(() => undefined)
    }
  }
  try {
    progress.stage('build')
    out('bundling the app with developer tools on')
    for (const result of (deps.sync ?? syncProject)(projectDir, 'wearos', { dev: true })) {
      out(`${result.platform}: synced app.js (${(result.bundleBytes / 1024).toFixed(1)} kB)`)
    }
    // The address the app uses depends on how the device reaches the host.
    const host = device.physical ? '127.0.0.1' : EMULATOR_HOST
    const targetOptions: TargetOptions = {
      device: options.device,
      deviceId: serial,
      launch: {
        env: {},
        devChannel: {
          server: `http://${host}:${server.port}`,
          token: server.deviceToken,
          client: clientId,
        },
        ...(device.physical ? { reversePort: server.port } : {}),
      },
    }
    const watched: DevTargetDeps = {
      ...deps,
      onStage: progress.stage,
      runner: async (command, args, runOptions) => {
        const result = await deps.runner(command, args, runOptions)
        if (command === 'adb' && args.includes('reverse') && result.code === 0) {
          reverseAdded = true
        }
        return result
      },
    }
    const followLog = async (): Promise<void> => {
      closeLogs()
      let pid: string | undefined
      for (let attempt = 0; attempt < PID_ATTEMPTS && pid === undefined; attempt++) {
        if (attempt > 0) {
          await (deps.sleep ?? sleep)(PID_WAIT_MS)
        }
        const found = await deps
          .capture('adb', ['-s', serial, 'shell', 'pidof', applicationId])
          .catch(() => undefined)
        pid = found?.code === 0 ? /\d+/.exec(found.stdout)?.[0] : undefined
      }
      // Filtering by process also keeps crash reports and the app's console;
      // without a process id only the shell's own tag is shown.
      const handle = deps.spawnStream(
        'adb',
        pid !== undefined
          ? ['-s', serial, 'logcat', `--pid=${pid}`]
          : ['-s', serial, 'logcat', '-s', 'wear'],
      )
      logs = handle
      handle.onLine(line => {
        if (logs === handle) {
          out(`[app] ${printable(line)}`)
        }
      })
      handle.onExit(exit => {
        if (logs === handle) {
          logs = undefined
          out(
            `the app's log stream ${exit.error ? `could not be started: ${exit.error.message}` : `ended (exit code ${exit.code})`}; the dev server keeps running. Type r then Enter to relaunch the app.`,
          )
        }
      })
    }

    const starter = appStarter({
      kind,
      progress,
      out,
      run: async part => {
        await runPlatform(projectDir, 'wearos', watched, targetOptions, part)
        await followLog()
        out(
          `wearos app started on ${device.physical ? 'the watch' : 'the emulator'} "${device.model || serial}"; it appears as a device session in the dev page`,
        )
        out('Type r then Enter to relaunch the app, Ctrl+C to stop.')
      },
      start: async () => {
        closeLogs()
        await runPlatform(projectDir, 'wearos', watched, targetOptions, { launchOnly: true })
        await followLog()
      },
    })
    await starter.first()
    relaunch = starter.relaunch

    return {
      server,
      clientId,
      relaunch,
      async close() {
        unfollow()
        closeLogs()
        await removeReverse()
        await server.close()
      },
    }
  } catch (error) {
    unfollow()
    closeLogs()
    await removeReverse()
    await server.close()
    throw error
  }
}
