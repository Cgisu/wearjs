import { spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import { createHash, randomBytes } from 'crypto'
import * as fs from 'fs'
import * as http from 'http'
import type { AddressInfo } from 'net'
import * as path from 'path'
import { build, context, formatMessages } from 'esbuild'
import type { BuildContext, BuildResult, Message } from 'esbuild'
import { DEVICE_SIZES, PAGE_CSS, PREVIEW_CSS } from '@wearjs/preview'
import {
  ASSETS_DIR,
  MAX_IMAGE_BYTES,
  contentTypeOf,
  isImageSrc,
  kindOfName,
  sniffImage,
} from '../assets'
import { createEditorLauncher, resolveProjectFile } from './dev-editor'
import type { LaunchOptions } from './dev-editor'
import {
  MAX_RESOLVE_FRAMES,
  createDeviceFrameResolver,
  createFrameResolver,
  describePosition,
  firstDeviceProjectFrame,
  firstProjectFrame,
} from './dev-frames'
import type { DeviceFrameResolver, FramePosition, FrameResolver } from './dev-frames'
import { WEAR_VERSIONS } from '@wearjs/core'
import { loadConfig } from '../config'
import { normalizeAllowList } from '../network-policy'
import { cliVersion } from '../version'
import { projectShellFingerprint, shellMismatchMessage } from './dev-fingerprint'
import { listRecordings } from '../testing/replay'
import { RECORDINGS_DIR, createRecordings, recordingForm, recordingStatement } from './dev-record'
import type { TargetState } from './dev-run'
import { createRelay, reloadInstruction, TOOL_ROUTE, tokenMatches } from './dev-sessions'
import type { RelayOptions, SessionRegistry } from './dev-sessions'
import {
  buildDeviceBundleDetailed,
  bundleDefine,
  devCapabilities,
  readBundleId,
  resolveAppEntry,
} from './sync'

export interface DevServerOptions {
  /** Port to listen on (default 5180); 0 picks a free one. */
  port?: number
  skin?: 'watchos' | 'wearos'
  /** A key of the preview's device sizes. */
  size?: string
  /** Open the page in the default browser. */
  open?: boolean
  /**
   * Let an editor frame the page: print a second URL that carries a per-start
   * embed token, and serve the page to a request with that token even when the
   * browser marks it cross-site, without the headers that forbid framing.
   */
  embed?: boolean
  /**
   * Print a `device: <base url> <token>` line that a device-side client uses
   * to reach the session relay. The routes are served either way; without the
   * flag the token is never printed.
   */
  devices?: boolean
  /**
   * Keep a device bundle (the bundle `wear sync --dev` writes, built again
   * after a source change) and tell the connected apps to load it. Default:
   * on with `devices`, off otherwise; `wear dev --target` turns it on.
   */
  deviceBundle?: boolean
  /** Quiet time after the last source change before the device bundle is built (default 150 ms). */
  deviceBundleDelayMs?: number
  /**
   * Record the device sessions (`wear dev --record`): each device build is
   * delivered in its recording form, and the records its script posts are
   * written to `.wear/recordings/` (dev-record.ts). Needs the device bundle.
   * With `appData`, the session's events are written too and a reload offers
   * the app's saved snapshot; without it, a reload leaves the snapshot where it
   * is, so the recording holds neither the app's state nor its screens.
   */
  record?: {
    appData: boolean
    /** Plugins and hosts whose data the recording withholds (`--redact`); see `parseRedactNames`. */
    redact?: string[]
  }
  /** The clock of the recordings' folder names; tests set it. */
  recordingClock?: () => Date
  /**
   * How long after Stop a recording whose session has not said hello for the
   * new script stays open (default 5000 ms); tests shorten it.
   */
  recordStopGraceMs?: number
  /**
   * The command the page's Replay runs, without its arguments (default: this
   * CLI's `bin/wear.js` under the running Node); tests replace it.
   */
  replayCommand?: string[]
  /**
   * Starts the app on the target again, or copies it once more when it did not
   * arrive: the page's Try again and, with the target on show, Reload app.
   * Set by `wear dev --target`; without it the page offers neither.
   */
  relaunch?: () => Promise<void>
  /** Timings of the device sessions; tests shorten them. */
  sessions?: RelayOptions
  /**
   * The shell fingerprint a development build of the project carries now, by
   * platform. Default: computed from the project (`projectShellFingerprint`)
   * at every reload, so a changed configuration, plugin or image counts at
   * once.
   */
  shellFingerprint?: (platform: string) => string
  /**
   * A device error that prints the same terminal line as one printed less
   * than this long ago, for the same session, is not printed again
   * (default 2000 ms).
   */
  deviceErrorRepeatMs?: number
  /** Module that provides `createPreviewPage`; tests point it at the preview sources. */
  previewEntry?: string
  /**
   * Directory that holds the inspector's `devtools.js` and `devtools.css`.
   * By default both are resolved from the `@wearjs/devtools` package; tests
   * point this at a fixture.
   */
  devtoolsDir?: string
  /**
   * The editor a click on a stack frame opens, as a command (`code`,
   * `"/path/to/editor" --reuse-window`). Without it the server reads
   * `WEAR_EDITOR`, `VISUAL` and `EDITOR`, then looks for `code` on PATH.
   */
  editor?: string
  /** Environment, process launch and clock of the editor launcher; tests replace them. */
  editorHost?: Pick<LaunchOptions, 'env' | 'onPath' | 'spawn' | 'now'>
  /** Terminal output (default `console.log`). */
  log?: (line: string) => void
}

/** One successful build of the device bundle. */
export interface DeviceBuild {
  /** Increases with each successful device build; safe in a file name. */
  id: string
  /** The content id the first line of `code` declares; see `buildDeviceBundleDetailed`. */
  contentId: string
  code: string
  bytes: number
  /** Set for the script of a test run: its reload keeps the app's saved snapshot. */
  keepSnapshot?: boolean
  /** Set for the recording form of a build (`wear dev --record`). */
  recording?: boolean
}

/** The device bundle of a running server. */
export interface DeviceBundles {
  /** The latest successful device build, if there was one. */
  current(): DeviceBuild | undefined
  /**
   * Makes `code` the current device build and sends its reload as a build
   * after a source change is sent: the script of a scenario that a device
   * session runs (`wear test --target`). Its content id is the one its first
   * line declares, or a hash of it. A later source change replaces it. With
   * `keepSnapshot` its reload leaves the snapshot the app saved for a
   * relaunch where it is (ChannelInstruction).
   */
  push(code: string, options?: { keepSnapshot?: boolean }): DeviceBuild
  /**
   * Called after each device build that follows the first one, once the
   * instruction was queued for the HTTP sessions. Returns the unsubscribe function.
   */
  subscribe(listener: (build: DeviceBuild) => void): () => void
}

export interface DevServer {
  url: string
  /** The page URL with the embed token; set when the `embed` option is on. */
  embedUrl?: string
  /** Secret of the device routes: distinct from the page and embed tokens. */
  deviceToken: string
  /**
   * The device sessions, for a client that runs in this process and speaks for
   * a device that has no route to the server (the console transport).
   */
  sessions: SessionRegistry
  /** The device bundle; `current()` is undefined when the server keeps none. */
  deviceBundles: DeviceBundles
  /**
   * Whether a reload must not go to the session: its app was built from
   * another native project than this one (`shell`, the fingerprint the app
   * reported, differs from the project's or is missing). A refusal is printed
   * and sent to the session's tools as an `error` event.
   */
  refuseReload(sessionId: string, shell: string | undefined): boolean
  /** Tell the pages where the app is on its way to the target. */
  setTarget(state: TargetState): void
  port: number
  close(): Promise<void>
}

export const DEFAULT_DEV_PORT = 5180

/** This CLI's entry, which the page's Replay runs as `wear replay`. */
const CLI_BIN = path.resolve(__dirname, '..', '..', 'bin', 'wear.js')

/** The replay the page started last. */
interface ReplayRun {
  name: string
  state: 'running' | 'done' | 'failed'
  inspector?: string
  /** The report's closing line, or the last line the replay printed. */
  text: string
  child: ChildProcess
}
/**
 * Device builds whose source maps the server keeps, newest first out of the
 * count: an app that reloaded to an earlier build is still read correctly.
 */
export const KEPT_DEVICE_BUILDS = 8
/** A debug build refuses a bundle over this size, and the server never announces one. */
export const MAX_DEVICE_BUNDLE_BYTES = 8 * 1024 * 1024

const MAX_LOG_BODY = 64 * 1024
const MAX_OPEN_BODY = 4 * 1024
const MAX_POSITION = 10_000_000
const MAX_LOG_ENTRIES = 200
const MAX_LOG_TEXT = 2000
const HEARTBEAT_MS = 25_000
const ROUTE = {
  client: '/__wear/client.js',
  app: '/__wear/app.js',
  devtoolsScript: '/__wear/devtools.js',
  devtoolsStyle: '/__wear/devtools.css',
  events: '/__wear/events',
  log: '/__wear/log',
  resolve: '/__wear/resolve',
  open: '/__wear/open',
  command: '/__wear/command',
  recording: '/__wear/recording',
  target: '/__wear/target',
}
/**
 * The query (`client=observer`) of an events stream that only watches: the
 * page's own second stream, which follows the session list, and an editor's.
 * It receives the same messages but never a page command, so each page has
 * one stream that does.
 */
export const OBSERVER_PARAM = 'client'
export const OBSERVER_VALUE = 'observer'
/** How long a page command waits for a page to connect when none is. */
const COMMAND_HOLD_MS = 30_000
const MAX_COMMAND_BODY = 64 * 1024
const MAX_SCREEN_ID = 200

/** A command for the app in the page, from an editor: the protocol's `navigate` and `back`. */
export type PageCommand =
  { type: 'navigate'; screenId: string; params?: Record<string, unknown> } | { type: 'back' }

/** The command in a body posted to the command route; undefined for anything else. */
export const parsePageCommand = (value: unknown): PageCommand | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const body = value as Record<string, unknown>
  if (body.type === 'back') {
    return { type: 'back' }
  }
  if (
    body.type !== 'navigate' ||
    typeof body.screenId !== 'string' ||
    body.screenId === '' ||
    body.screenId.length > MAX_SCREEN_ID
  ) {
    return undefined
  }
  const { params } = body
  if (params === undefined) {
    return { type: 'navigate', screenId: body.screenId }
  }
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return undefined
  }
  return { type: 'navigate', screenId: body.screenId, params: params as Record<string, unknown> }
}
/**
 * Prefix of the image route. A request path is `/__wear/` plus an image
 * `src` (`assets/<path>`), so the preview builds a URL by prepending
 * `ASSET_BASE` to the `src` of an image node.
 */
const ASSET_BASE = '/__wear/'
const ASSET_ROUTE = `${ASSET_BASE}${ASSETS_DIR}/`

interface BuildState {
  id: string
  code?: string
  error?: string
}

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

/** Terminal-safe single entry: control characters (escape sequences) are removed. */
const cleanLogText = (text: string): string => {
  let cleaned = ''
  for (const char of text.slice(0, MAX_LOG_TEXT).replace(/\r\n?|\n/g, '\n  ')) {
    const code = char.charCodeAt(0)
    if (char === '\n' || (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f))) {
      cleaned += char
    }
  }
  return cleaned
}

/** The line the dev server prints for the page URL; editors parse it, so its form is stable. */
export const DEV_URL_PREFIX = 'wear dev: '
/**
 * The network policy the page applies to the app's `fetch`: `network.allow`
 * of `wear.config.json`, normalized, read again at each load of the page. A
 * configuration that cannot be read gives an empty list, which allows every
 * HTTPS host.
 */
const pageNetwork = (projectDir: string): { allow: string[] } => {
  try {
    return { allow: normalizeAllowList(loadConfig(projectDir).network?.allow) }
  } catch {
    return { allow: [] }
  }
}

/** The app's name for the page's bar; undefined when the configuration cannot be read. */
const pageTitle = (projectDir: string): string | undefined => {
  try {
    return loadConfig(projectDir).appName
  } catch {
    return undefined
  }
}

/** The line printed with `--embed`; editors parse it, so its form is stable. */
export const EMBED_URL_PREFIX = 'embed: '
/** The line printed with `--devices`: `device: <base url> <token>`; clients parse it. */
export const DEVICE_LINE_PREFIX = 'device: '
/**
 * The line printed with `--embed`: `tools: <base url> <token>`, the token of
 * the page's own routes (events, resolve, sessions, commands). An editor that
 * frames the page reads it to follow device sessions and to send the page a
 * command; anyone holding the embed URL can read the same token from the page.
 */
export const TOOLS_LINE_PREFIX = 'tools: '

interface DevtoolsAssets {
  script: string
  style: string
}

/**
 * Read the inspector's script and stylesheet once. The package exposes them
 * as `./devtools.js` and `./devtools.css`; they exist only after it is built.
 */
const loadDevtoolsAssets = (
  dir: string | undefined,
): { assets?: DevtoolsAssets; reason?: string } => {
  const files = dir
    ? [path.join(dir, 'devtools.js'), path.join(dir, 'devtools.css')]
    : (['@wearjs/devtools/devtools.js', '@wearjs/devtools/devtools.css'] as const).map(
        specifier => {
          try {
            return require.resolve(specifier, { paths: [__dirname] })
          } catch {
            return specifier
          }
        },
      )
  try {
    return {
      assets: {
        script: fs.readFileSync(files[0], 'utf8'),
        style: fs.readFileSync(files[1], 'utf8'),
      },
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const detail = code === 'ENOENT' ? 'files not found' : String(code ?? (error as Error).message)
    return {
      reason: `${detail} (${files.map(file => path.basename(file)).join(', ')} from ${dir ?? '@wearjs/devtools'}); build the @wearjs/devtools package`,
    }
  }
}

const pageHtml = (config: unknown, inspector: boolean): string =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wear dev</title>
<style>${PREVIEW_CSS}</style>
<style>${PAGE_CSS}</style>
${inspector ? `<link rel="stylesheet" href="${ROUTE.devtoolsStyle}">\n` : ''}</head>
<body>
<div id="wear-root"></div>
<script type="application/json" id="wear-config">${escapeScriptJson(config)}</script>
${inspector ? `<script src="${ROUTE.devtoolsScript}"></script>\n` : ''}<script src="${ROUTE.client}"></script>
<script src="${ROUTE.app}"></script>
</body>
</html>
`

// With the inspector, the preview page leaves its right column empty and the
// inspector mounts there; a failed inspector script falls back to the console.
//
// The inspector follows the page's target: the page-hook adapter for the app
// in this page, a relay adapter (with the mirror drawn from its render events)
// for a device session. Switching unmounts and mounts it again.
const clientSource = (previewEntry: string, inspector: boolean): string => `
import { createPreviewPage, sessionUrl, withMirror } from ${JSON.stringify(previewEntry)}
const config = JSON.parse(document.getElementById('wear-config').textContent)
const root = document.getElementById('wear-root')
${
  inspector
    ? `const tools = globalThis.WearDevtools
if (tools && typeof tools.mountDevtools === 'function') {
  // The compare choice is kept in the inspector's storage, beside its own.
  const storage = typeof tools.createStorage === 'function' ? tools.createStorage() : undefined
  const page = createPreviewPage(root, Object.assign({}, config, { panel: 'none', storage }))
  // Made for each mount: the page and the inspector share one scheme (the
  // system's, or the one an embedding editor posts), read when it mounts.
  // Session files: Save goes to the host that frames the page once it has
  // offered to save (an editor's panel), and through the browser's download
  // otherwise; Open uses the browser's file chooser.
  const browserFiles = typeof tools.createBrowserFiles === 'function' ? tools.createBrowserFiles() : undefined
  const sharedFeatures = () => Object.assign({
    highlight: path => page.highlight(path),
    onPreviewSelect: listener => page.onPick(listener),
    colorScheme: page.colorScheme,
    onColorSchemeChange: listener => page.onColorSchemeChange(listener),
  }, browserFiles ? {
    saveFile: file => page.saveToHost(file) || browserFiles.saveFile(file),
    openFile: () => browserFiles.openFile(),
  } : {})
  const adapterFor = target => {
    const shared = sharedFeatures()
    const relay = config.session && config.session.relay
    if (target.kind !== 'device' || !relay || typeof tools.createRelayAdapter !== 'function') {
      // Frames of the console are mapped and opened through the dev server.
      return tools.createPageHookAdapter(Object.assign({}, shared, {
        openInEditor: (file, line, column) => page.openInEditor(file, line, column),
        resolveFrames: positions => page.resolveFrames(positions),
      }))
    }
    // The script the app runs is named by its latest hello; a position is
    // asked about together with it, so a reload in between is not misread.
    let script
    const base = tools.createRelayAdapter(Object.assign({
      eventsUrl: sessionUrl(relay.eventsUrl, target.session.id),
      commandsUrl: sessionUrl(relay.commandsUrl, target.session.id),
      // The global fetch is the app's (network policy, listed as its requests).
      fetch: page.fetch,
      // Frames of the app's script are mapped and opened through the dev server.
      openInEditor: (file, line, column) => page.openInEditor(file, line, column),
      resolveFrames: positions => page.resolveDeviceFrames(target.session.id, positions, script),
    }, shared))
    const observing = onEvent => {
      // A tap in the mirror is a command too: like the inspector, the mirror
      // sends none to an app of another developer-tools protocol.
      let otherProtocol = false
      const connection = base.connect(event => {
        if (event && event.type === 'hello') {
          script = typeof event.bundleId === 'string' ? event.bundleId : undefined
          otherProtocol = event.protocolVersion !== ${WEAR_VERSIONS.devtools}
        }
        onEvent(event)
      })
      const allowed = method => command => {
        if (!otherProtocol) {
          connection[method](command)
        }
      }
      instruct = connection.instruct ? allowed('instruct') : undefined
      return Object.assign({}, connection, { send: allowed('send') })
    }
    return Object.assign({}, base, { connect: withMirror(page.mirror, observing) })
  }
  let mounted
  let stopDim
  // Sends a display instruction to the device on show; set by its connection.
  let instruct
  // The bar's Dim: a watch says in its session whether its screen is dimmed.
  const followDim = (session, send) => {
    const show = () => {
      const { connection, display } = session.snapshot
      const platform = connection.hello && connection.hello.platform
      page.setDeviceDim(send && (platform === 'watchos' || platform === 'wearos')
        ? { dimmed: display.dimmed, set: dimmed => send({ channel: 'display', state: dimmed ? 'dimmed' : 'on' }) }
        : undefined)
    }
    show()
    return session.subscribe(show)
  }
  const mount = target => {
    if (mounted) {
      stopDim && stopDim()
      mounted.unmount()
    }
    stopDim = instruct = undefined
    // The page's bar has the status and Dim, so the inspector shows neither.
    mounted = tools.mountDevtools(page.panelRoot, adapterFor(target), { hostBar: true })
    if (target.kind === 'device') {
      stopDim = followDim(mounted.session, instruct)
    }
  }
  mount(page.target)
  page.onTargetChange(mount)
  // An app that restarts its script (a reload from the dev server, or a
  // relaunch) says hello again with the same client id; the relay clears the
  // session's buffer and keeps its id, so the page's target does not change.
  // The session list carries the time of the last hello: when it moves for
  // the session on show, the inspector (and the mirror it feeds) starts over.
  // This stream only watches (${OBSERVER_PARAM}=${OBSERVER_VALUE}): an editor's command goes
  // to the page's own stream, never here.
  //
  // The browser's DevTools panel follows a device session the way this page
  // does: it reads the sessions listed here and opens the relay routes of
  // one. The routes carry this page's token, which stays in the page.
  let listed = []
  const relayRoutes = config.session && config.session.relay
  if (relayRoutes) {
    globalThis.__WEAR_DEV_SESSIONS__ = {
      list: () => listed.slice(),
      eventsUrl: id => sessionUrl(relayRoutes.eventsUrl, id),
      commandsUrl: id => sessionUrl(relayRoutes.commandsUrl, id),
      // The browser's own fetch for the relay routes: the global one is the app's.
      fetch: page.fetch,
    }
  }
  try {
    const connectedAt = {}
    const follow = new EventSource(config.session.eventsUrl + '&${OBSERVER_PARAM}=${OBSERVER_VALUE}')
    follow.onmessage = message => {
      try {
        const data = JSON.parse(message.data)
        if (data.type !== 'sessions') return
        listed = Array.isArray(data.sessions) ? data.sessions : []
        for (const item of data.sessions) {
          const before = connectedAt[item.id]
          connectedAt[item.id] = item.connectedAt
          const target = page.target
          if (before !== undefined && before !== item.connectedAt && target.kind === 'device' && target.session.id === item.id) {
            mount(target)
          }
        }
      } catch (ignored) {}
    }
  } catch (ignored) {}
  globalThis.__WEAR_PAGE__ = page
} else {
  globalThis.__WEAR_PAGE__ = createPreviewPage(root, config)
}`
    : `globalThis.__WEAR_PAGE__ = createPreviewPage(root, config)`
}
`

// The bundle follows on the same line: a line of its own would move every
// position of the source map by one for a page loaded while the build is broken.
const buildErrorScript = (text: string): string =>
  `(globalThis.__WEAR_PAGE__ && globalThis.__WEAR_PAGE__.showBuildError(${escapeScriptJson(text)}));`

const formatErrors = async (errors: Message[]): Promise<string> =>
  (await formatMessages(errors, { kind: 'error', color: false, terminalWidth: 100 })).join('\n')

const openUrl = (url: string): void => {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]]
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true })
    child.on('error', () => undefined)
    child.unref()
  } catch {
    // The URL is printed anyway.
  }
}

/**
 * Serve the app in the browser on the loopback interface: bundle it for the
 * browser, draw it with the preview renderer, rebuild on change and push
 * reloads and build errors to the page.
 *
 * The bundle runs in the browser's engine. The limits of the watch engines are
 * enforced by `wear sync`, not by this server.
 */
export async function startDevServer(
  projectDir: string,
  options: DevServerOptions = {},
): Promise<DevServer> {
  const out = options.log ?? ((line: string) => console.log(line))
  const entry = resolveAppEntry(projectDir)
  const skin = options.skin
  if (skin !== undefined && skin !== 'watchos' && skin !== 'wearos') {
    throw new Error(`Unknown skin "${String(skin)}". Use watchos or wearos.`)
  }
  if (
    options.size !== undefined &&
    !Object.prototype.hasOwnProperty.call(DEVICE_SIZES, options.size)
  ) {
    throw new Error(
      `Unknown size "${options.size}". Use one of: ${Object.keys(DEVICE_SIZES).join(', ')}.`,
    )
  }
  const requestedPort = options.port ?? DEFAULT_DEV_PORT
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid port "${String(options.port)}". Use --port <0-65535>.`)
  }

  const token = randomBytes(24).toString('hex')
  const tokenBuffer = Buffer.from(token)
  // A separate secret: it unlocks only the page, never the event or log routes.
  const embedToken = options.embed ? randomBytes(24).toString('hex') : undefined
  const embedBuffer = embedToken === undefined ? undefined : Buffer.from(embedToken)
  const deviceToken = randomBytes(24).toString('hex')
  const clients = new Set<http.ServerResponse>()
  // The streams of pages, which take page commands; editors' streams are not here.
  const pageClients = new Set<http.ServerResponse>()
  let heldCommand: { frame: string; until: number } | undefined
  let buildCount = 0
  let state: BuildState = { id: '0' }
  let lastGoodCode: string | undefined
  // The positions the page reports belong to the bundle it loaded: the
  // resolver is that of the last good build and answers only for its id.
  let resolver: { id: string; get(): FrameResolver } | undefined
  let closed = false

  const send = (message: unknown): void => {
    const frame = `data: ${JSON.stringify(message)}\n\n`
    for (const client of clients) {
      client.write(frame)
    }
  }

  // esbuild reports every (re)build here; the first one resolves `firstBuild`.
  let startedAt = Date.now()
  let resolveFirst: () => void = () => undefined
  const firstBuild = new Promise<void>(resolve => {
    resolveFirst = resolve
  })
  let first = true
  const onBuilt = async (result: BuildResult): Promise<void> => {
    const id = String(++buildCount)
    if (result.errors.length > 0 || !result.outputFiles || result.outputFiles.length === 0) {
      const error = await formatErrors(result.errors)
      state = { id: state.id, code: lastGoodCode, error: error || 'Build failed' }
      out(`build failed:\n${state.error}`)
      send({ type: 'build-error', text: state.error })
    } else {
      const code = result.outputFiles[0].text
      lastGoodCode = code
      state = { id, code }
      let built: FrameResolver | undefined
      resolver = {
        id,
        get: () => (built ??= createFrameResolver(code, projectDir)),
      }
      out(
        `rebuilt in ${Date.now() - startedAt} ms (${(Buffer.byteLength(code) / 1024).toFixed(1)} kB)`,
      )
      send({ type: 'build-ok', id })
      if (!first) {
        send({ type: 'reload', id })
        scheduleDeviceBuild()
      }
    }
    first = false
    resolveFirst()
  }

  let ctx: BuildContext | undefined
  let server: http.Server | undefined
  let allowedHosts = new Set<string>()
  let boundPort = 0

  // The device bundle: the pipeline of `wear sync --dev`, rebuilt after a
  // source change. The browser build's watch is the only trigger. A build
  // waits for a quiet moment, so a burst of saves gives one build and one
  // reload, and a build that fails leaves the previous bundle in place.
  const deviceEnabled = options.deviceBundle ?? Boolean(options.devices)
  if (options.record && !deviceEnabled) {
    throw new Error('A recording needs the device bundle: use --record with --target or --devices.')
  }
  // Recording is a switch of the running server: `--record` turns it on at
  // the start, and the page's Record and Stop turn it on and off. What a
  // recording leaves out and withholds is fixed by the options.
  const recordAppData = options.record?.appData === true
  const recordRedact = options.record?.redact ?? []
  let recordMode = options.record !== undefined
  const recordings = deviceEnabled
    ? createRecordings({
        projectDir,
        appData: recordAppData,
        redact: recordRedact,
        cliVersion: cliVersion(),
        out,
        now: options.recordingClock,
      })
    : undefined
  // The last device build, which every session and the console transport of a
  // physical Apple Watch are given.
  let deviceBuild: DeviceBuild | undefined
  let deviceCount = 0
  let deviceTimer: NodeJS.Timeout | undefined
  const deviceListeners = new Set<(build: DeviceBuild) => void>()
  // The maps of the last few device builds, by the content id the bundle
  // declares. The app reports that id, so a position is read through the map
  // of the exact script that raised it and never through another build's.
  const keptBuilds = new Map<string, DeviceFrameResolver>()
  const keepBuild = (contentId: string, resolver: DeviceFrameResolver): void => {
    keptBuilds.delete(contentId)
    keptBuilds.set(contentId, resolver)
    for (const oldest of Array.from(keptBuilds.keys())) {
      if (keptBuilds.size <= KEPT_DEVICE_BUILDS) {
        break
      }
      keptBuilds.delete(oldest)
    }
  }
  const printedErrors = new Map<string, number>()
  const printDeviceError = (
    session: { id: string; name?: string },
    event: Record<string, unknown>,
    script: string | undefined,
  ): void => {
    if (event.type !== 'error' || typeof event.message !== 'string') {
      return
    }
    const name = typeof event.name === 'string' && event.name !== '' ? event.name : 'Error'
    const resolver = script === undefined ? undefined : keptBuilds.get(script)
    const frame =
      resolver && typeof event.stack === 'string'
        ? firstDeviceProjectFrame(event.stack.slice(0, MAX_LOG_TEXT), resolver)
        : undefined
    const line = cleanLogText(
      `[${session.name ?? session.id}:error] ${name}: ${event.message}${frame ? ` (${describePosition(frame)})` : ''}`,
    )
    const key = `${session.id}\0${line}`
    const at = Date.now()
    const before = printedErrors.get(key)
    if (before !== undefined && at - before < (options.deviceErrorRepeatMs ?? 2000)) {
      return
    }
    if (printedErrors.size >= 100) {
      printedErrors.clear()
    }
    printedErrors.set(key, at)
    out(line)
  }
  const expectedShell =
    options.shellFingerprint ??
    ((platform: string) => projectShellFingerprint(projectDir, platform))
  // A reload replaces a working script with one that needs the native side of
  // this project; an app built from another one would fail at its first call
  // to a missing handler, so it keeps its script and the developer is told.
  const refuseReload = (sessionId: string, shell: string | undefined): boolean => {
    const session = relay.registry.get(sessionId)
    // The session of a replay is no device: it runs the recording's script.
    if (!session || session.replay === true) {
      return true
    }
    const device = session.name ?? session.id
    let message: string
    try {
      if (shell !== undefined && shell === expectedShell(session.platform)) {
        return false
      }
      message = shellMismatchMessage(device, session.platform)
    } catch (error) {
      message =
        `The native project for ${session.platform} cannot be generated (${error instanceof Error ? error.message : String(error)}), ` +
        `so the app on ${device} was not reloaded; the running script was left as it is.`
    }
    out(message)
    relay.registry.report(session.id, {
      type: 'error',
      at: Date.now(),
      context: 'reload',
      name: 'ShellMismatch',
      message,
    })
    return true
  }
  const relay = createRelay(
    {
      deviceToken,
      onEvent: (session, event, script) => {
        printDeviceError(session, event, script)
        recordings?.event(session, event)
      },
      onRecord: (session, event, shell) => recordings?.record({ ...session, shell }, event),
      allowedHosts: () => allowedHosts,
      port: () => boundPort,
      bundle: () => deviceBuild,
      // An app that connects, or connects again, running an older script than
      // the newest build (it was built before an edit, or was relaunched) gets
      // a reload for that build. The built-in bundle can only be build 1, so
      // nothing is sent while no later build exists. The app reports the build
      // it loaded in every hello after a reload, so this cannot repeat: it
      // queues only when a build newer than the reported one exists. The
      // registry replaces an older queued reload, so one is queued at most.
      // The recording form of build 1 is not the built-in bundle, so with
      // --record an app that runs another script is reloaded to it too.
      onHello: (session, info) => {
        const build = deviceBuild
        if (
          !deviceEnabled ||
          info.replay === true ||
          build === undefined ||
          (deviceCount < 2 && build.recording !== true) ||
          info.bundle === build.id
        ) {
          return
        }
        if (refuseReload(session.id, info.shell)) {
          return
        }
        if (relay.registry.sendInstruction(session.id, reloadInstruction(build)) === 'queued') {
          out(
            `session ${session.name ?? session.id} connected with ${info.bundle === undefined ? 'its built-in script' : `build ${info.bundle}`}; reload to build ${build.id} queued`,
          )
        }
      },
    },
    options.sessions,
  )
  const buildDevice = (announce: boolean): void => {
    deviceTimer = undefined
    if (closed) {
      return
    }
    const started = Date.now()
    try {
      const id = String(deviceCount + 1)
      const detailed = buildDeviceBundleDetailed(projectDir, { dev: true, entry })
      if (detailed.contentId === undefined || detailed.maps === undefined) {
        throw new Error('the development bundle has no content id')
      }
      // With --record the reload delivers the recording form of the build.
      const form =
        recordings && recordMode
          ? recordingForm(detailed, projectDir, { redact: recordRedact })
          : undefined
      const code = form ? form.code : detailed.code
      const bytes = Buffer.byteLength(code)
      if (bytes > MAX_DEVICE_BUNDLE_BYTES) {
        throw new Error(
          `the device bundle is ${(bytes / 1048576).toFixed(1)} MB; a development build loads at most ${MAX_DEVICE_BUNDLE_BYTES / 1048576} MB`,
        )
      }
      const build: DeviceBuild = {
        id,
        contentId: form ? form.contentId : detailed.contentId,
        code,
        bytes,
        ...(form ? { recording: true } : {}),
        ...(form && !recordAppData ? { keepSnapshot: true } : {}),
      }
      // The plain build stays readable: an app runs it until its reload.
      keepBuild(
        detailed.contentId,
        createDeviceFrameResolver({ code: detailed.code, maps: detailed.maps }, projectDir),
      )
      if (form) {
        keepBuild(
          form.contentId,
          createDeviceFrameResolver(
            { code, maps: detailed.maps, leadingLines: form.leadingLines },
            projectDir,
          ),
        )
        recordings?.keep(form)
      }
      deviceCount++
      deviceBuild = build
      if (!announce) {
        return
      }
      announceBuild(build, started)
    } catch (error) {
      const text = `device build failed: ${error instanceof Error ? error.message : String(error)}`
      out(`${text}\nthe device keeps running the previous build`)
      send({ type: 'build-error', text })
    }
  }
  // Sends the reload of `build`, which is current already, to the sessions
  // and to the listeners (the console transport of a physical watch).
  const announceBuild = (build: DeviceBuild, started: number): void => {
    const bytes = build.bytes
    // The bundle is current before the instruction exists, so an app that
    // acts on it at once finds the build it was told about.
    const refused: string[] = []
    const sessions = relay.registry.broadcastInstruction(
      reloadInstruction(build),
      (session, shell) => {
        if (refuseReload(session.id, shell)) {
          refused.push(session.id)
          return false
        }
        return true
      },
    )
    const size = `${(bytes / 1024).toFixed(1)} kB, ${Date.now() - started} ms`
    if (sessions > 0) {
      out(
        `device build ${build.id} (${size}): reload sent to ${sessions} session${sessions === 1 ? '' : 's'}`,
      )
    } else if (refused.length > 0) {
      out(`device build ${build.id} (${size}): no reload sent`)
    } else if (deviceListeners.size === 0) {
      out(`device build ${build.id} (${size}): no device session is connected`)
    }
    for (const listener of Array.from(deviceListeners)) {
      listener(build)
    }
  }
  function scheduleDeviceBuild(): void {
    if (!deviceEnabled || closed) {
      return
    }
    clearTimeout(deviceTimer)
    deviceTimer = setTimeout(() => buildDevice(true), options.deviceBundleDelayMs ?? 150)
  }
  relay.registry.subscribe(sessions => {
    send({ type: 'sessions', sessions })
    // A recording ends with its session.
    if (recordings) {
      const ids = new Set(sessions.map(session => session.id))
      for (const id of recordings.active().keys()) {
        if (!ids.has(id)) {
          recordings.end(id, 'the session ended')
        }
      }
    }
  })
  if (recordings && recordMode) {
    out(recordingStatement(recordAppData, recordRedact))
  }

  // What the page shows of recording and replay: sent to every page when it
  // changes and to each page that connects.
  let replay: ReplayRun | undefined
  const recordingsMessage = (): unknown => ({
    type: 'recordings',
    state: {
      on: recordMode,
      statement: recordingStatement(recordAppData, recordRedact),
      active: Array.from(recordings?.active().values() ?? []).map(dir => path.basename(dir)),
      list: listRecordings(projectDir).map(item => ({
        name: item.name,
        ...(item.platform === undefined ? {} : { platform: item.platform }),
        ...(item.device === undefined ? {} : { device: item.device }),
        entries: item.entries,
        events: item.events,
      })),
      ...(replay
        ? {
            replay: {
              name: replay.name,
              state: replay.state,
              ...(replay.inspector === undefined ? {} : { inspector: replay.inspector }),
              text: replay.text,
            },
          }
        : {}),
    },
  })
  let target: TargetState | undefined
  const targetMessage = (): unknown => ({ type: 'target', ...target })
  const sendRecordings = (): void => {
    if (recordings && !closed) {
      send(recordingsMessage())
    }
  }
  recordings?.onChange(sendRecordings)
  let stopTimer: NodeJS.Timeout | undefined
  // Record and Stop of the page: the device bundle is built again in the
  // other form, and the reload carries it to the sessions. A recording ends
  // when its session says hello for the new script; one that is still open
  // a few seconds later (the device did not reload) is ended here.
  const setRecordMode = (on: boolean): void => {
    if (recordMode === on || !recordings) {
      return
    }
    recordMode = on
    if (on) {
      out(recordingStatement(recordAppData, recordRedact))
    }
    clearTimeout(stopTimer)
    buildDevice(true)
    if (!on) {
      stopTimer = setTimeout(() => {
        for (const id of Array.from(recordings.active().keys())) {
          recordings.end(id, 'stopped')
        }
      }, options.recordStopGraceMs ?? 5000)
      stopTimer.unref()
    }
    sendRecordings()
  }
  // A replay of a recording of the project as a process of its own, which
  // says hello to the device routes as a session named after the recording.
  const startReplay = (name: string, debug: boolean): { status: number; text: string } => {
    if (!listRecordings(projectDir).some(item => item.name === name)) {
      return { status: 404, text: `No recording "${name}" in ${RECORDINGS_DIR}/.` }
    }
    if (replay?.state === 'running') {
      return { status: 409, text: `The replay of ${replay.name} is still running.` }
    }
    const command = options.replayCommand ?? [process.execPath, CLI_BIN]
    const child = spawn(
      command[0],
      [
        ...command.slice(1),
        'replay',
        name,
        '--to',
        `http://127.0.0.1:${boundPort}`,
        ...(debug ? ['--inspect=0', '--break', 'error'] : []),
      ],
      {
        cwd: projectDir,
        env: { ...process.env, WEAR_DEVICE_TOKEN: deviceToken },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    const run: ReplayRun = { name, state: 'running', text: '', child }
    let closing = ''
    replay = run
    const onText = (chunk: Buffer): void => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        const text = cleanLogText(line.trim())
        if (text === '') {
          continue
        }
        out(`[replay] ${text}`)
        run.text = text
        const address = /Waiting for a debugger on (ws:\/\/\S+)/.exec(text)
        if (address) {
          run.inspector = address[1]
          sendRecordings()
        }
        if (/^(no difference in |\d+ differences? in |stopped at entry )/.test(text)) {
          closing = text
          // The report is the end of the replay; a debugger that stays attached
          // keeps the process until it disconnects.
          run.state = 'done'
          run.inspector = undefined
          sendRecordings()
        }
      }
    }
    child.stdout?.on('data', onText)
    child.stderr?.on('data', onText)
    child.once('error', error => {
      run.state = 'failed'
      run.text = error.message
      sendRecordings()
    })
    child.once('exit', code => {
      if (run.state === 'running') {
        run.state = closing !== '' ? 'done' : 'failed'
        run.text =
          closing !== '' ? closing : `the replay ended with status ${String(code)}: ${run.text}`
      }
      run.inspector = undefined
      sendRecordings()
    })
    sendRecordings()
    return { status: 204, text: '' }
  }
  const cleanup = async (): Promise<void> => {
    recordings?.close()
    clearTimeout(stopTimer)
    if (replay?.state === 'running') {
      replay.child.kill()
    }
    clearTimeout(deviceTimer)
    deviceTimer = undefined
    deviceListeners.clear()
    relay.close()
    for (const client of clients) {
      client.end()
    }
    clients.clear()
    pageClients.clear()
    heldCommand = undefined
    await ctx?.dispose()
    ctx = undefined
  }

  try {
    ctx = await context({
      entryPoints: [entry],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      sourcemap: 'inline',
      write: false,
      define: bundleDefine(true, devCapabilities(projectDir)),
      absWorkingDir: projectDir,
      logLevel: 'silent',
      plugins: [
        {
          name: 'wear-dev-events',
          setup(b) {
            b.onStart(() => {
              startedAt = Date.now()
            })
            b.onEnd(result => onBuilt(result))
          },
        },
      ],
    })
    await ctx.watch()
    await firstBuild
    if (deviceEnabled && lastGoodCode !== undefined) {
      buildDevice(false)
    }

    const loaded = loadDevtoolsAssets(options.devtoolsDir)
    const devtools = loaded.assets
    if (!devtools) {
      out(`inspector unavailable: ${loaded.reason}; using the console panel`)
    }
    const previewEntry = options.previewEntry ?? '@wearjs/preview'
    const clientBuild = await build({
      stdin: {
        contents: clientSource(previewEntry, devtools !== undefined),
        // Resolve the preview package from the CLI's own location, not the project's.
        resolveDir: path.resolve(__dirname, '..', '..'),
        sourcefile: 'wear-dev-client.js',
        loader: 'js',
      },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
    })
    const clientCode = clientBuild.outputFiles[0].text

    const securityHeaders = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    const reply = (
      res: http.ServerResponse,
      status: number,
      type: string | undefined,
      body: string | Buffer,
      extra: Record<string, string> = {},
    ): void => {
      res.writeHead(status, {
        ...securityHeaders,
        ...(type ? { 'Content-Type': type } : {}),
        ...extra,
      })
      res.end(body)
    }
    const deny = (res: http.ServerResponse, status: number, text: string): void =>
      reply(res, status, 'text/plain; charset=utf-8', `${text}\n`)

    // The images of the project's `<appDir>/assets/` folder, for the preview and
    // the mirror of a device session. Whatever is not a plain image path of that
    // folder, or resolves (through a link) outside it, is a 404.
    const assetsRoot = path.join(path.dirname(entry), ASSETS_DIR)
    const handleAsset = (res: http.ServerResponse, src: string): void => {
      try {
        const root = fs.realpathSync(assetsRoot)
        const file = fs.realpathSync(path.join(root, ...src.split('/').slice(1)))
        const relative = path.relative(root, file)
        if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
          deny(res, 404, 'Not found')
          return
        }
        const stat = fs.statSync(file)
        if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES) {
          deny(res, 404, 'Not found')
          return
        }
        const data = fs.readFileSync(file)
        // Served by the kind of the extension, so the content must be that kind.
        if (sniffImage(data) !== kindOfName(src)) {
          deny(res, 404, 'Not found')
          return
        }
        reply(res, 200, contentTypeOf(src), data, { 'Content-Length': String(data.length) })
      } catch {
        deny(res, 404, 'Not found')
      }
    }

    // Read a JSON body of at most `limit` bytes and hand it on; the failures
    // (too large, malformed) are answered here.
    const readJson = (
      req: http.IncomingMessage,
      res: http.ServerResponse,
      limit: number,
      onBody: (parsed: unknown) => void,
    ): void => {
      const declared = Number(req.headers['content-length'] ?? 0)
      if (declared > limit) {
        res.setHeader('Connection', 'close')
        deny(res, 413, 'Payload too large')
        req.resume()
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      let rejected = false
      req.on('data', (chunk: Buffer) => {
        if (rejected) {
          return
        }
        size += chunk.length
        if (size > limit) {
          rejected = true
          chunks.length = 0
          res.setHeader('Connection', 'close')
          deny(res, 413, 'Payload too large')
          return
        }
        chunks.push(chunk)
      })
      req.on('error', () => undefined)
      req.on('end', () => {
        if (rejected) {
          return
        }
        let parsed: unknown
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          deny(res, 400, 'Malformed JSON')
          return
        }
        onBody(parsed)
      })
    }

    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value)

    // The positions of a page belong to one served bundle; they are answered
    // only while that bundle is still the current one.
    const isBundleUrl = (url: string): boolean => {
      try {
        const parsed = new URL(url)
        return (
          parsed.protocol === 'http:' &&
          parsed.pathname === ROUTE.app &&
          parsed.search === '' &&
          allowedHosts.has(parsed.host)
        )
      } catch {
        return false
      }
    }
    const resolverFor = (build: unknown): FrameResolver | undefined =>
      resolver !== undefined && build === state.id && build === resolver.id
        ? resolver.get()
        : undefined

    const handleLog = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      readJson(req, res, MAX_LOG_BODY, parsed => {
        if (!Array.isArray(parsed)) {
          deny(res, 400, 'Expected a JSON array')
          return
        }
        for (const item of parsed.slice(0, MAX_LOG_ENTRIES)) {
          if (typeof item !== 'object' || item === null) {
            continue
          }
          const { kind, text, stack, build } = item as {
            kind?: unknown
            text?: unknown
            stack?: unknown
            build?: unknown
          }
          if (typeof text !== 'string') {
            continue
          }
          // An error from the page names the first place in the developer's
          // own source its stack passes through.
          let where = ''
          const current =
            kind === 'error' && typeof stack === 'string' ? resolverFor(build) : undefined
          if (current && typeof stack === 'string') {
            const frame = firstProjectFrame(stack.slice(0, MAX_LOG_TEXT), current, isBundleUrl)
            where = frame ? ` (${describePosition(frame)})` : ''
          }
          out(`${kind === 'error' ? '[app:error]' : '[app]'} ${cleanLogText(text + where)}`)
        }
        res.writeHead(204, securityHeaders)
        res.end()
      })
    }

    const handleResolve = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      readJson(req, res, MAX_LOG_BODY, parsed => {
        if (!isRecord(parsed) || !Array.isArray(parsed.frames)) {
          deny(res, 400, 'Expected { build, frames }')
          return
        }
        if (parsed.frames.length > MAX_RESOLVE_FRAMES) {
          deny(res, 400, `At most ${MAX_RESOLVE_FRAMES} frames`)
          return
        }
        if (parsed.session !== undefined) {
          // Positions of a device session, read through the map of the script
          // the session reported. A page that names the script it asks about
          // is answered only while the session still runs that script.
          const id = parsed.session
          if (typeof id !== 'string' || !relay.registry.has(id)) {
            deny(res, 404, 'Unknown session')
            return
          }
          const script = relay.registry.script(id)
          const asked = parsed.script
          const resolverOfScript =
            script !== undefined && (asked === undefined || asked === script)
              ? keptBuilds.get(script)
              : undefined
          const found = resolverOfScript
            ? resolverOfScript.resolve(parsed.frames)
            : parsed.frames.map(() => null)
          reply(res, 200, 'application/json; charset=utf-8', JSON.stringify({ frames: found }))
          return
        }
        const current = resolverFor(parsed.build)
        const answers = current
          ? current.resolve(parsed.frames as FramePosition[], isBundleUrl)
          : parsed.frames.map(() => null)
        reply(res, 200, 'application/json; charset=utf-8', JSON.stringify({ frames: answers }))
      })
    }

    const launcher = createEditorLauncher({
      projectDir,
      editor: options.editor,
      log: out,
      ...options.editorHost,
    })
    const handleOpen = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      readJson(req, res, MAX_OPEN_BODY, parsed => {
        if (!isRecord(parsed)) {
          deny(res, 400, 'Expected { file, line }')
          return
        }
        const { line, column } = parsed
        const position = (value: unknown): value is number =>
          typeof value === 'number' &&
          Number.isInteger(value) &&
          value >= 1 &&
          value <= MAX_POSITION
        if (!position(line) || (column !== undefined && !position(column))) {
          deny(res, 400, 'Expected a line and a column from 1')
          return
        }
        // Only a file that the current bundle was made from, found inside the project.
        const known =
          typeof parsed.file === 'string' &&
          (resolver?.get().projectFiles().has(parsed.file) ||
            Array.from(keptBuilds.values()).some(kept =>
              kept.projectFiles().has(String(parsed.file)),
            ))
        const file = known ? resolveProjectFile(projectDir, parsed.file) : undefined
        if (file === undefined) {
          deny(res, 404, 'Not found')
          return
        }
        const result = launcher.open(file, line, column ?? 1)
        if (result.status === 204) {
          res.writeHead(204, securityHeaders)
          res.end()
        } else if (result.status === 501) {
          deny(res, 501, result.message ?? 'No editor')
        } else {
          deny(res, 429, 'Too many requests')
        }
      })
    }

    // A command for the app in the page (an editor's "show this screen"). It
    // goes to every page that is connected; while none is (the editor has
    // just opened its panel), the latest one waits for the next page for a
    // short time. The page passes it to the app it shows.
    const handleCommand = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      readJson(req, res, MAX_COMMAND_BODY, parsed => {
        const command = parsePageCommand(parsed)
        if (!command) {
          deny(res, 400, 'Expected a navigate or back command')
          return
        }
        const frame = `data: ${JSON.stringify({ type: 'command', command })}\n\n`
        if (pageClients.size === 0) {
          heldCommand = { frame, until: Date.now() + COMMAND_HOLD_MS }
          res.writeHead(202, securityHeaders)
          res.end()
          return
        }
        heldCommand = undefined
        for (const client of pageClients) {
          client.write(frame)
        }
        res.writeHead(204, securityHeaders)
        res.end()
      })
    }

    // The page's Record, Stop and Replay. Recording needs the device bundle.
    const handleRecording = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      readJson(req, res, MAX_COMMAND_BODY, parsed => {
        if (!recordings) {
          deny(
            res,
            404,
            'Recording needs the device bundle: start wear dev with --target or --devices.',
          )
          return
        }
        const action = isRecord(parsed) ? parsed.action : undefined
        let result = { status: 204, text: '' }
        if (action === 'start' || action === 'stop') {
          setRecordMode(action === 'start')
        } else if (
          action === 'replay' &&
          isRecord(parsed) &&
          typeof parsed.name === 'string' &&
          parsed.name.length <= 200
        ) {
          result = startReplay(parsed.name, parsed.debug === true)
        } else {
          result = { status: 400, text: 'Expected start, stop or replay with a recording name.' }
        }
        if (result.status === 204) {
          res.writeHead(204, securityHeaders)
          res.end()
        } else {
          deny(res, result.status, result.text)
        }
      })
    }

    // The page's Try again and Reload app: the app on the target starts again.
    const handleTarget = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      readJson(req, res, MAX_COMMAND_BODY, parsed => {
        const { relaunch } = options
        if (!relaunch) {
          deny(res, 404, 'There is no target: start wear dev with --target.')
          return
        }
        if (!isRecord(parsed) || parsed.action !== 'relaunch') {
          deny(res, 400, 'Expected relaunch.')
          return
        }
        if (target?.run?.state === 'running') {
          deny(res, 409, 'The app is on its way to the target already.')
          return
        }
        relaunch().catch((error: unknown) => {
          out(error instanceof Error ? error.message : String(error))
        })
        res.writeHead(204, securityHeaders)
        res.end()
      })
    }

    const handleEvents = (res: http.ServerResponse, editor: boolean): void => {
      res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
      })
      res.write(': connected\n\n')
      res.write(
        `data: ${JSON.stringify(
          state.error
            ? { type: 'build-error', text: state.error }
            : { type: 'build-ok', id: state.id },
        )}\n\n`,
      )
      res.write(
        `data: ${JSON.stringify({ type: 'sessions', sessions: relay.registry.list() })}\n\n`,
      )
      if (recordings) {
        res.write(`data: ${JSON.stringify(recordingsMessage())}\n\n`)
      }
      if (target) {
        res.write(`data: ${JSON.stringify(targetMessage())}\n\n`)
      }
      clients.add(res)
      if (!editor) {
        pageClients.add(res)
        if (heldCommand && heldCommand.until >= Date.now()) {
          res.write(heldCommand.frame)
        }
        heldCommand = undefined
      }
      res.on('close', () => {
        clients.delete(res)
        pageClients.delete(res)
      })
    }

    server = http.createServer((req, res) => {
      let url: URL
      try {
        // Only the path and query are used; the Host header is checked below.
        url = new URL(req.url ?? '/', 'http://localhost')
      } catch {
        deny(res, 400, 'Bad request')
        return
      }
      // Device routes have their own Host, header and token checks.
      if (relay.isDeviceRoute(url.pathname)) {
        relay.handleDevice(req, res, url)
        return
      }
      const host = req.headers.host
      if (host === undefined || !allowedHosts.has(host)) {
        deny(res, 403, 'Forbidden host')
        return
      }
      // With --embed, the page itself (and only the page) is served to a
      // request that carries the embed token, even when the browser labels it
      // cross-site: an editor's webview is another origin. The token is what
      // restricts who can frame the page; only the process that started the
      // server knows the URL that holds it. The framed document's own requests
      // are same-origin and need no exception.
      const embedOk =
        embedBuffer !== undefined &&
        req.method === 'GET' &&
        url.pathname === '/' &&
        tokenMatches(embedBuffer, url.searchParams.get('embed'))
      // Browsers label where a request comes from. Another site, or another
      // local server's page, must not load the bundle or the page as a
      // subresource; a direct navigation carries "none".
      const fetchSite = req.headers['sec-fetch-site']
      if (
        !embedOk &&
        fetchSite !== undefined &&
        fetchSite !== 'same-origin' &&
        fetchSite !== 'none'
      ) {
        deny(res, 403, 'Forbidden: cross-site request')
        return
      }
      if (req.method !== 'GET' && req.method !== 'POST') {
        deny(res, 405, 'Method not allowed')
        return
      }
      // Judged on the path as sent: the URL parser would fold `..` and
      // `%2e%2e` away and turn a traversal into some other route.
      const rawPath = (req.url ?? '').split(/[?#]/, 1)[0]
      if (req.method === 'GET' && rawPath.startsWith(ASSET_ROUTE)) {
        const src = rawPath.slice(ASSET_BASE.length)
        if (isImageSrc(src)) {
          handleAsset(res, src)
        } else {
          deny(res, 404, 'Not found')
        }
        return
      }
      const route = url.pathname
      const tool = relay.isToolRoute(route)
      const guarded =
        route === ROUTE.events ||
        route === ROUTE.log ||
        route === ROUTE.resolve ||
        route === ROUTE.open ||
        route === ROUTE.command ||
        route === ROUTE.recording ||
        route === ROUTE.target ||
        tool
      if (guarded && !tokenMatches(tokenBuffer, url.searchParams.get('token'))) {
        deny(res, 403, 'Forbidden')
        return
      }
      if (req.method === 'POST') {
        if (
          route !== ROUTE.log &&
          route !== ROUTE.resolve &&
          route !== ROUTE.open &&
          route !== ROUTE.command &&
          route !== ROUTE.recording &&
          route !== ROUTE.target &&
          route !== TOOL_ROUTE.commands
        ) {
          deny(res, 404, 'Not found')
          return
        }
        if (
          !req.headers.origin ||
          !allowedHosts.has(req.headers.origin.replace(/^http:\/\//, ''))
        ) {
          deny(res, 403, 'Forbidden origin')
          return
        }
        if (route === TOOL_ROUTE.commands) {
          relay.handleTool(req, res, url)
        } else if (route === ROUTE.resolve) {
          handleResolve(req, res)
        } else if (route === ROUTE.open) {
          handleOpen(req, res)
        } else if (route === ROUTE.command) {
          handleCommand(req, res)
        } else if (route === ROUTE.recording) {
          handleRecording(req, res)
        } else if (route === ROUTE.target) {
          handleTarget(req, res)
        } else {
          handleLog(req, res)
        }
        return
      }
      if (route === TOOL_ROUTE.events) {
        relay.handleTool(req, res, url)
        return
      }
      switch (route) {
        case '/':
          reply(
            res,
            200,
            'text/html; charset=utf-8',
            pageHtml(
              {
                title: pageTitle(projectDir),
                skin,
                size: options.size,
                assetBase: ASSET_BASE,
                network: pageNetwork(projectDir),
                // Served to the editor's frame: the page may hand session files
                // to the frame's host once the host offers it.
                ...(embedOk ? { embedded: true } : {}),
                session: {
                  eventsUrl: `${ROUTE.events}?token=${token}`,
                  logUrl: `${ROUTE.log}?token=${token}`,
                  resolveUrl: `${ROUTE.resolve}?token=${token}`,
                  openUrl: `${ROUTE.open}?token=${token}`,
                  ...(recordings ? { recordingUrl: `${ROUTE.recording}?token=${token}` } : {}),
                  ...(options.relaunch ? { targetUrl: `${ROUTE.target}?token=${token}` } : {}),
                  buildId: state.id,
                  relay: {
                    eventsUrl: `${TOOL_ROUTE.events}?token=${token}`,
                    commandsUrl: `${TOOL_ROUTE.commands}?token=${token}`,
                  },
                },
              },
              devtools !== undefined,
            ),
            embedOk
              ? {}
              : { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" },
          )
          return
        case ROUTE.client:
          reply(res, 200, 'text/javascript; charset=utf-8', clientCode)
          return
        case ROUTE.devtoolsScript:
        case ROUTE.devtoolsStyle:
          if (!devtools) {
            deny(res, 404, 'Not found')
          } else if (route === ROUTE.devtoolsScript) {
            reply(res, 200, 'text/javascript; charset=utf-8', devtools.script)
          } else {
            reply(res, 200, 'text/css; charset=utf-8', devtools.style)
          }
          return
        case ROUTE.app:
          // After a failed rebuild the last good bundle still runs; the leading
          // script reports the error to the page.
          reply(
            res,
            200,
            'text/javascript; charset=utf-8',
            (state.error ? buildErrorScript(state.error) : '') + (state.code ?? ''),
          )
          return
        case ROUTE.events:
          handleEvents(res, url.searchParams.get(OBSERVER_PARAM) === OBSERVER_VALUE)
          return
        default:
          deny(res, 404, 'Not found')
      }
    })

    const httpServer = server
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', (error: NodeJS.ErrnoException) => {
        reject(
          error.code === 'EADDRINUSE'
            ? new Error(`Port ${requestedPort} is already in use. Choose another with --port <n>.`)
            : error,
        )
      })
      httpServer.listen(requestedPort, '127.0.0.1', () => resolve())
    })
    const port = (httpServer.address() as AddressInfo).port
    boundPort = port
    allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`])

    const heartbeat = setInterval(() => {
      for (const client of clients) {
        client.write(': keep-alive\n\n')
      }
    }, HEARTBEAT_MS)
    heartbeat.unref()

    const url = `http://127.0.0.1:${port}/`
    out(`${DEV_URL_PREFIX}${url}`)
    const embedUrl = embedToken === undefined ? undefined : `${url}?embed=${embedToken}`
    if (embedUrl !== undefined) {
      out(`${EMBED_URL_PREFIX}${embedUrl}`)
      out(`${TOOLS_LINE_PREFIX}http://127.0.0.1:${port} ${token}`)
    }
    if (options.devices) {
      out(`${DEVICE_LINE_PREFIX}http://127.0.0.1:${port} ${deviceToken}`)
    }
    if (options.open) {
      openUrl(url)
    }

    return {
      url,
      embedUrl,
      deviceToken,
      sessions: relay.registry,
      deviceBundles: {
        current: () => deviceBuild,
        push(code, pushOptions = {}) {
          const bytes = Buffer.byteLength(code)
          if (bytes > MAX_DEVICE_BUNDLE_BYTES) {
            throw new Error(
              `the script is ${(bytes / 1048576).toFixed(1)} MB; a development build loads at most ${MAX_DEVICE_BUNDLE_BYTES / 1048576} MB`,
            )
          }
          const build: DeviceBuild = {
            id: String(++deviceCount),
            contentId:
              readBundleId(code) ?? createHash('sha256').update(code).digest('hex').slice(0, 16),
            code,
            bytes,
            ...(pushOptions.keepSnapshot === true ? { keepSnapshot: true } : {}),
          }
          deviceBuild = build
          announceBuild(build, Date.now())
          return build
        },
        subscribe(listener) {
          deviceListeners.add(listener)
          return () => {
            deviceListeners.delete(listener)
          }
        },
      },
      refuseReload,
      setTarget(state) {
        target = state
        if (!closed) {
          send(targetMessage())
        }
      },
      port,
      async close() {
        if (closed) {
          return
        }
        closed = true
        clearInterval(heartbeat)
        await cleanup()
        await new Promise<void>(resolve => {
          httpServer.close(() => resolve())
          httpServer.closeAllConnections()
        })
      },
    }
  } catch (error) {
    await cleanup()
    server?.close()
    throw error
  }
}
