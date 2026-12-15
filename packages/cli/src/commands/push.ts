import * as crypto from 'crypto'
import * as fs from 'fs'
import * as http2 from 'http2'
import * as os from 'os'
import * as path from 'path'
import { CONFIG_FILE, loadConfig } from '../config'
import type { CommandCapturer } from '../exec'
import { watchAppBundleId, requireTeamId } from '../platforms/watchos'
import { parseAdbDevices, pickWearTarget, wearosApplicationId } from '../platforms/wearos'
import {
  DEVICECTL_LIST_ARGS,
  parseDevicectlDevices,
  pickPhysicalWatch,
} from '../platforms/watchos-device'

export type PushPriority = 'low' | 'default' | 'high'
export type PushEnvironment = 'development' | 'production'
export type PushPlatform = 'watchos' | 'wearos'

export interface PushOptions {
  title?: string
  body?: string
  data?: string
  priority?: string
  id?: string
  category?: string
  token?: string
  production?: boolean
  project?: string
  dryRun?: boolean
  platform?: string
}

export interface HttpRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

export interface HttpResponse {
  status: number
  body: string
}

/** Everything `runPush` touches outside the process, so tests can replace it. */
export interface PushDeps {
  connect: (authority: string) => http2.ClientHttp2Session
  capture: CommandCapturer
  home: string
  env: Record<string, string | undefined>
  cwd: string
  now: () => number
  /** One HTTPS request, for the Firebase calls; the default uses global fetch. */
  http?: (request: HttpRequest, timeoutMs: number) => Promise<HttpResponse>
  timeoutMs?: number
  /** Pause between attempts to copy the token off the watch. */
  retryDelayMs?: number
}

async function defaultHttp(request: HttpRequest, timeoutMs: number): Promise<HttpResponse> {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: AbortSignal.timeout(timeoutMs),
  })
  return { status: response.status, body: await response.text() }
}

export const defaultPushDeps = (capture: CommandCapturer, cwd: string): PushDeps => ({
  connect: authority => http2.connect(authority),
  capture,
  home: os.homedir(),
  env: process.env,
  cwd,
  now: () => Date.now(),
  http: defaultHttp,
})

export const APNS_SANDBOX_HOST = 'api.sandbox.push.apple.com'
export const APNS_PRODUCTION_HOST = 'api.push.apple.com'
export const MAX_PAYLOAD_BYTES = 4096
const ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/
const TOKEN_PATTERN = /^[0-9a-f]+$/
/** Where the watch app writes its device token, inside its data container. */
export const WATCH_TOKEN_SOURCE = 'Library/Application Support/wearjs/push-token.json'
const NO_TOKEN_HELP =
  'Open the app once on the watch with capabilities.push on, keep the watch awake and unlocked, then run this again, or pass --token <hex>'
/** A sleeping watch drops the device connection; a few attempts ride that out. */
const COPY_ATTEMPTS = 3

const base64url = (input: Buffer | string): string => Buffer.from(input).toString('base64url')

/** An ES256 provider token for APNs: header {alg, kid}, claims {iss, iat}. */
export function createJwt(key: string, keyId: string, teamId: string, nowMs: number): string {
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId }))
  const claims = base64url(JSON.stringify({ iss: teamId, iat: Math.floor(nowMs / 1000) }))
  const data = `${header}.${claims}`
  const signature = crypto.sign('sha256', Buffer.from(data), {
    key: crypto.createPrivateKey(key),
    dsaEncoding: 'ieee-p1363',
  })
  return `${data}.${base64url(signature)}`
}

const LEVELS: Record<PushPriority, string> = {
  low: 'passive',
  default: 'active',
  high: 'time-sensitive',
}

export interface PushPayloadInput {
  title: string
  body?: string
  id: string
  priority: PushPriority
  data?: Record<string, unknown>
  /** A push category the app registered with `registerForPush`: its buttons show. */
  category?: string
}

/** The notification JSON APNs delivers; the "wearjs" key carries what the app reads back. */
export function buildPayload(input: PushPayloadInput): string {
  const aps: Record<string, unknown> = {
    alert:
      input.body === undefined ? { title: input.title } : { title: input.title, body: input.body },
  }
  if (input.priority !== 'low') aps.sound = 'default'
  aps['interruption-level'] = LEVELS[input.priority]
  // aps.category names the category for the system; the shell reads wearjs.category.
  if (input.category !== undefined) aps.category = input.category
  const payload = JSON.stringify({
    aps,
    wearjs: JSON.stringify({
      id: input.id,
      priority: input.priority,
      data: input.data,
      category: input.category,
    }),
  })
  const bytes = Buffer.byteLength(payload, 'utf8')
  if (bytes > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `The push payload is ${bytes} bytes; APNs accepts at most ${MAX_PAYLOAD_BYTES}. Shorten the text or --data.`,
    )
  }
  return payload
}

export interface PushResponse {
  status: number
  reason?: string
}

/** Message for an APNs failure, with what to change. */
export function describeFailure(
  response: PushResponse,
  environment: PushEnvironment,
  topic: string,
): string {
  const sandbox = environment === 'development'
  const other = sandbox ? 'with --production' : 'without --production'
  switch (response.reason) {
    case 'BadDeviceToken':
      return (
        `APNs rejected the device token (BadDeviceToken). The token belongs to a different environment than ` +
        `the ${sandbox ? 'sandbox' : 'production'} server used here: a development build needs the sandbox, ` +
        `a TestFlight or App Store build needs --production. Try again ${other}, or pass a fresh --token.`
      )
    case 'DeviceTokenNotForTopic':
      return `The token was issued for another app than ${topic} (DeviceTokenNotForTopic). Check the bundle id in wear.config.json and use a token from that app.`
    case 'TopicDisallowed':
      return `The key is not allowed to push to ${topic} (TopicDisallowed). Enable the APNs service on the key at developer.apple.com and check the bundle id.`
    case 'ExpiredProviderToken':
    case 'InvalidProviderToken':
      return `APNs rejected the signing token (${response.reason}). Check the key id (push.apnsKeyId or WEAR_APNS_KEY_ID), watchos.teamId and that the key file belongs to that key id.`
    case 'BadEnvironmentKeyIdInToken':
      return `The key cannot be used for this environment (BadEnvironmentKeyIdInToken). Use a key that is enabled for both Sandbox and Production, or switch ${other}.`
    case 'Unregistered':
    case 'ExpiredToken':
      return `The device token is no longer valid (${response.reason}). Open the app on the watch to register again, then run this again.`
    case 'PayloadTooLarge':
      return `APNs says the payload is too large (PayloadTooLarge); the limit is ${MAX_PAYLOAD_BYTES} bytes.`
    case 'TooManyRequests':
      return 'APNs is rate limiting this device (TooManyRequests). Wait a moment and try again.'
    default:
      return `APNs answered ${response.status}${response.reason ? ` ${response.reason}` : ''}.`
  }
}

export interface PushRequest {
  host: string
  path: string
  headers: Record<string, string>
  payload: string
}

/** Send one request over one HTTP/2 connection and resolve with the status and reason. */
export function sendRequest(
  request: PushRequest,
  deps: Pick<PushDeps, 'connect' | 'timeoutMs'>,
): Promise<PushResponse> {
  return new Promise((resolve, reject) => {
    const session = deps.connect(`https://${request.host}`)
    let settled = false
    const finish = (error: Error | undefined, response?: PushResponse): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      session.close()
      if (error) reject(error)
      else resolve(response as PushResponse)
    }
    const timer = setTimeout(() => {
      session.destroy()
      finish(new Error(`APNs did not answer within ${(deps.timeoutMs ?? 15000) / 1000} s.`))
    }, deps.timeoutMs ?? 15000)
    session.on('error', error =>
      finish(new Error(`Could not reach ${request.host}: ${error.message}`)),
    )
    const stream = session.request({
      ':method': 'POST',
      ':path': request.path,
      ...request.headers,
    })
    let status = 0
    let text = ''
    stream.setEncoding('utf8')
    stream.on('response', headers => {
      status = Number(headers[':status'])
    })
    stream.on('data', (chunk: string) => {
      text += chunk
    })
    stream.on('error', error =>
      finish(new Error(`The request to ${request.host} failed: ${error.message}`)),
    )
    stream.on('end', () => {
      let reason: string | undefined
      try {
        const parsed = JSON.parse(text) as { reason?: unknown }
        if (typeof parsed.reason === 'string') reason = parsed.reason
      } catch {
        // an empty body on success
      }
      finish(undefined, { status, reason })
    })
    stream.end(request.payload)
  })
}

/** The project directory: --project, WEAR_PROJECT, else the nearest ancestor with wear.config.json. */
export function findProject(
  project: string | undefined,
  env: Record<string, string | undefined>,
  cwd: string,
): string {
  const given = project ?? env.WEAR_PROJECT
  if (given) return path.resolve(cwd, given)
  let dir = path.resolve(cwd)
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILE))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) {
      throw new Error(
        `No ${CONFIG_FILE} found in ${cwd} or above. Run from the project or pass --project <dir>.`,
      )
    }
    dir = parent
  }
}

const expandHome = (value: string, home: string): string =>
  value === '~' ? home : value.startsWith('~/') ? path.join(home, value.slice(2)) : value

const realOrResolved = (file: string): string => {
  try {
    return fs.realpathSync(file)
  } catch {
    return path.resolve(file)
  }
}

/** The key file path; refuses one inside the project directory. */
export function resolveKeyFile(
  keyId: string,
  configured: string | undefined,
  projectDir: string,
  deps: Pick<PushDeps, 'env' | 'home' | 'cwd'>,
): string {
  const chosen = deps.env.WEAR_APNS_KEY_PATH || configured
  const file = chosen
    ? path.resolve(deps.cwd, expandHome(chosen, deps.home))
    : path.join(deps.home, '.wearjs', `AuthKey_${keyId}.p8`)
  const relative = path.relative(realOrResolved(projectDir), realOrResolved(file))
  if (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    throw new Error(
      `The APNs key file ${file} is inside the project directory. Move it out (for example to ~/.wearjs/) so it is never committed.`,
    )
  }
  return file
}

type TokenCache = Record<
  string,
  Partial<Record<PushEnvironment, { token: string; updated: string }>>
>

const cacheFile = (home: string): string => path.join(home, '.wearjs', 'push-tokens.json')

const readCache = (home: string): TokenCache => {
  try {
    const parsed = JSON.parse(fs.readFileSync(cacheFile(home), 'utf8')) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as TokenCache) : {}
  } catch {
    return {}
  }
}

export function writeCachedToken(
  home: string,
  topic: string,
  environment: PushEnvironment,
  token: string,
  updated: string,
): void {
  const cache = readCache(home)
  cache[topic] = { ...cache[topic], [environment]: { token, updated } }
  const file = cacheFile(home)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`, { mode: 0o600 })
  fs.chmodSync(file, 0o600)
}

const normalizeToken = (token: string): string => {
  const hex = token.trim().toLowerCase()
  if (!TOKEN_PATTERN.test(hex)) throw new Error('The device token must be hexadecimal text.')
  return hex
}

/** Copy the token file out of the watch app's data container and cache it. */
export async function readTokenFromWatch(
  topic: string,
  environment: PushEnvironment,
  deps: Pick<PushDeps, 'capture' | 'home' | 'retryDelayMs'>,
): Promise<string> {
  const listed = await deps.capture('xcrun', DEVICECTL_LIST_ARGS)
  if (listed.code !== 0) {
    throw new Error(
      `No device token found and "xcrun devicectl list devices" failed. ${NO_TOKEN_HELP}.`,
    )
  }
  const watch = pickPhysicalWatch(parseDevicectlDevices(listed.stdout))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-push-'))
  const destination = path.join(dir, 'push-token.json')
  try {
    const copyArgs = [
      'devicectl',
      'device',
      'copy',
      'from',
      '--device',
      watch.id,
      '--domain-type',
      'appDataContainer',
      '--domain-identifier',
      topic,
      '--source',
      WATCH_TOKEN_SOURCE,
      '--destination',
      destination,
      '--quiet',
    ]
    let copied = await deps.capture('xcrun', copyArgs, { quiet: true })
    for (let attempt = 1; attempt < COPY_ATTEMPTS && copied.code !== 0; attempt++) {
      await new Promise(resolve => setTimeout(resolve, deps.retryDelayMs ?? 2000))
      copied = await deps.capture('xcrun', copyArgs, { quiet: true })
    }
    if (copied.code !== 0 || !fs.existsSync(destination)) {
      throw new Error(`Could not read the push token from "${watch.name}". ${NO_TOKEN_HELP}.`)
    }
    let info: { token?: unknown; environment?: unknown; updated?: unknown }
    try {
      info = JSON.parse(fs.readFileSync(destination, 'utf8')) as typeof info
    } catch {
      throw new Error(`The push token file on "${watch.name}" is not valid JSON. ${NO_TOKEN_HELP}.`)
    }
    if (typeof info.token !== 'string' || info.token === '') {
      throw new Error(`The watch has no push token yet. ${NO_TOKEN_HELP}.`)
    }
    const token = normalizeToken(info.token)
    const tokenEnvironment: PushEnvironment =
      info.environment === 'production' ? 'production' : 'development'
    writeCachedToken(
      deps.home,
      topic,
      tokenEnvironment,
      token,
      typeof info.updated === 'number'
        ? new Date(info.updated).toISOString()
        : typeof info.updated === 'string'
          ? info.updated
          : new Date().toISOString(),
    )
    if (tokenEnvironment !== environment) {
      throw new Error(
        `The watch app registered for ${tokenEnvironment === 'production' ? 'production' : 'the sandbox'}, but this push targets ${environment === 'production' ? 'production' : 'the sandbox'}. ` +
          (environment === 'production' ? 'Leave out --production.' : 'Use --production.'),
      )
    }
    return token
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const redact = (headers: Record<string, string>): Record<string, string> => ({
  ...headers,
  authorization: 'bearer <redacted>',
})

/** --platform, else watchos when the project has it, else wearos when it has that. */
export function choosePlatform(requested: string | undefined, projectDir: string): PushPlatform {
  if (requested !== undefined) {
    if (requested !== 'watchos' && requested !== 'wearos') {
      throw new Error(`--platform must be watchos or wearos, not "${requested}".`)
    }
    return requested
  }
  if (fs.existsSync(path.join(projectDir, 'platforms', 'watchos'))) return 'watchos'
  if (fs.existsSync(path.join(projectDir, 'platforms', 'wearos'))) return 'wearos'
  return 'watchos'
}

/** Run `wear push`; returns the lines to print and throws with a fix on failure. */
export async function runPush(options: PushOptions, deps: PushDeps): Promise<string[]> {
  if (!options.title) throw new Error('--title <text> is required.')
  const priority = (options.priority ?? 'default') as PushPriority
  if (!(priority in LEVELS))
    throw new Error(`--priority must be low, default or high, not "${options.priority}".`)
  const id = options.id ?? `push-${deps.now()}`
  if (!ID_PATTERN.test(id)) {
    throw new Error(`--id "${id}" must be 1-64 characters from A-Z, a-z, 0-9, ".", "_" and "-".`)
  }
  let data: Record<string, unknown> | undefined
  if (options.data !== undefined) {
    let parsed: unknown
    try {
      parsed = JSON.parse(options.data)
    } catch {
      throw new Error('--data must be a JSON object, for example --data \'{"screen":"home"}\'.')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('--data must be a JSON object, for example --data \'{"screen":"home"}\'.')
    }
    data = parsed as Record<string, unknown>
  }
  const { category } = options
  if (category !== undefined && (!ID_PATTERN.test(category) || category.startsWith('wearjs.'))) {
    throw new Error(
      `--category "${category}" must be 1-64 characters from A-Z, a-z, 0-9, ".", "_" and "-", and not start with "wearjs.".`,
    )
  }
  const projectDir = findProject(options.project, deps.env, deps.cwd)
  const config = loadConfig(projectDir)
  const platform = choosePlatform(options.platform, projectDir)
  if (platform === 'wearos') {
    return runFcmPush(options, { id, priority, data, category }, { projectDir, config }, deps)
  }
  const payload = buildPayload({
    title: options.title,
    body: options.body,
    id,
    priority,
    data,
    category,
  })
  const ctx = {
    projectDir,
    config,
    platformDir: path.join(projectDir, 'platforms', 'watchos'),
    plugins: [],
  }
  const teamId = requireTeamId(ctx, 'wear push')
  const topic = watchAppBundleId(ctx)
  const environment: PushEnvironment = options.production ? 'production' : 'development'
  const host = options.production ? APNS_PRODUCTION_HOST : APNS_SANDBOX_HOST
  const envName = options.production ? 'production' : 'sandbox'

  let token: string
  let fromCache = false
  if (options.token) {
    token = normalizeToken(options.token)
  } else {
    const cached = readCache(deps.home)[topic]?.[environment]?.token
    if (cached) {
      token = normalizeToken(cached)
      fromCache = true
    } else {
      token = await readTokenFromWatch(topic, environment, deps)
    }
  }

  const headersFor = (jwt: string): Record<string, string> => ({
    authorization: `bearer ${jwt}`,
    'apns-topic': topic,
    'apns-push-type': 'alert',
    'apns-priority': priority === 'low' ? '5' : '10',
    'content-type': 'application/json',
  })
  const requestFor = (jwt: string, deviceToken: string): PushRequest => ({
    host,
    path: `/3/device/${deviceToken}`,
    headers: headersFor(jwt),
    payload,
  })

  if (options.dryRun) {
    const request = requestFor('', token)
    return [
      `POST https://${host}${request.path}`,
      ...Object.entries(redact(request.headers)).map(([name, value]) => `${name}: ${value}`),
      '',
      payload,
    ]
  }

  const keyId = deps.env.WEAR_APNS_KEY_ID || config.push?.apnsKeyId
  if (!keyId) {
    throw new Error('No APNs key id. Set push.apnsKeyId in wear.config.json or WEAR_APNS_KEY_ID.')
  }
  const keyFile = resolveKeyFile(keyId, config.push?.apnsKeyPath, projectDir, deps)
  if (!fs.existsSync(keyFile)) {
    throw new Error(
      `The APNs key file ${keyFile} does not exist. Download AuthKey_${keyId}.p8 from developer.apple.com › Keys and save it there, or set push.apnsKeyPath.`,
    )
  }
  let jwt: string
  try {
    jwt = createJwt(fs.readFileSync(keyFile, 'utf8'), keyId, teamId, deps.now())
  } catch {
    throw new Error(`The APNs key file ${keyFile} could not be used as a P-256 private key (.p8).`)
  }

  let response = await sendRequest(requestFor(jwt, token), deps)
  const stale =
    response.reason === 'BadDeviceToken' ||
    response.reason === 'Unregistered' ||
    response.reason === 'ExpiredToken'
  if (fromCache && stale) {
    const fresh = await readTokenFromWatch(topic, environment, deps)
    if (fresh !== token) {
      token = fresh
      response = await sendRequest(requestFor(jwt, token), deps)
    }
  }
  if (response.status !== 200) throw new Error(describeFailure(response, environment, topic))
  return [`push sent to ${topic} (${envName})`]
}

// ---- Wear OS: Firebase Cloud Messaging (HTTP v1) ----

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
export const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'
/** Where the Wear OS app writes its FCM token, in its private files directory. */
export const WEAROS_TOKEN_SOURCE = 'files/wearjs/push-token.json'
const NO_FCM_TOKEN_HELP =
  'Open the app once on the watch with capabilities.push on (a debug build), keep the watch connected over adb, then run this again, or pass --token <token>'

export interface ServiceAccount {
  client_email: string
  private_key: string
  project_id: string
}

/** An RS256 JWT that a service account exchanges for an access token. */
export function createServiceAccountJwt(
  account: Pick<ServiceAccount, 'client_email' | 'private_key'>,
  nowMs: number,
): string {
  const iat = Math.floor(nowMs / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: FCM_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat,
      exp: iat + 3600,
    }),
  )
  const data = `${header}.${claims}`
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(data)
  return `${data}.${base64url(signer.sign(account.private_key))}`
}

export function buildFcmBody(token: string, input: PushPayloadInput): string {
  const wearjs: Record<string, unknown> = { id: input.id, title: input.title }
  if (input.body !== undefined) wearjs.body = input.body
  wearjs.priority = input.priority
  if (input.data !== undefined) wearjs.data = input.data
  if (input.category !== undefined) wearjs.category = input.category
  const body = JSON.stringify({
    message: {
      token,
      data: { wearjs: JSON.stringify(wearjs) },
      android: { priority: 'HIGH' },
    },
  })
  const bytes = Buffer.byteLength(body, 'utf8')
  if (bytes > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `The push message is ${bytes} bytes; FCM accepts at most ${MAX_PAYLOAD_BYTES}. Shorten the text or --data.`,
    )
  }
  return body
}

const insideProject = (file: string, projectDir: string): boolean => {
  const relative = path.relative(realOrResolved(projectDir), realOrResolved(file))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** The service account file path; refuses one inside the project directory. */
export function resolveServiceAccountFile(
  configured: string | undefined,
  projectDir: string,
  deps: Pick<PushDeps, 'env' | 'home' | 'cwd'>,
): string {
  const chosen = deps.env.WEAR_FCM_SERVICE_ACCOUNT || configured
  if (!chosen) {
    throw new Error(
      'No Firebase service account. Set push.fcmServiceAccountPath in wear.config.json or WEAR_FCM_SERVICE_ACCOUNT to the key file (Firebase console > Project settings > Service accounts).',
    )
  }
  const file = path.resolve(deps.cwd, expandHome(chosen, deps.home))
  if (insideProject(file, projectDir)) {
    throw new Error(
      `The service account file ${file} is inside the project directory. Move it out (for example to ~/.wearjs/) so it is never committed.`,
    )
  }
  return file
}

function readServiceAccount(file: string): ServiceAccount {
  if (!fs.existsSync(file)) throw new Error(`The service account file ${file} does not exist.`)
  let parsed: Partial<ServiceAccount>
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ServiceAccount>
  } catch {
    throw new Error(`The service account file ${file} is not valid JSON.`)
  }
  for (const key of ['client_email', 'private_key', 'project_id'] as const) {
    if (typeof parsed[key] !== 'string' || parsed[key] === '') {
      throw new Error(`The service account file ${file} has no "${key}".`)
    }
  }
  return parsed as ServiceAccount
}

/** Fail before sending when google-services.json names another Firebase project. */
function checkProjectMatch(
  configured: string | undefined,
  account: ServiceAccount,
  projectDir: string,
  deps: Pick<PushDeps, 'home'>,
): void {
  if (!configured) return
  const file = path.resolve(projectDir, expandHome(configured, deps.home))
  let projectId: unknown
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      project_info?: { project_id?: unknown }
    }
    projectId = parsed.project_info?.project_id
  } catch {
    return
  }
  if (typeof projectId === 'string' && projectId !== account.project_id) {
    throw new Error(
      `The Firebase project differs: ${file} is for "${projectId}" but the service account is for "${account.project_id}". Use a service account key from "${projectId}".`,
    )
  }
}

interface FcmError {
  status?: string
  message?: string
  errorCode?: string
}

const parseFcmError = (body: string): FcmError => {
  try {
    const error = (JSON.parse(body) as { error?: Record<string, unknown> }).error
    if (!error || typeof error !== 'object') return {}
    const details = Array.isArray(error.details) ? (error.details as Record<string, unknown>[]) : []
    const code = details.find(detail => typeof detail?.errorCode === 'string')?.errorCode
    return {
      status: typeof error.status === 'string' ? error.status : undefined,
      message: typeof error.message === 'string' ? error.message : undefined,
      errorCode: typeof code === 'string' ? code : undefined,
    }
  } catch {
    return {}
  }
}

const isBadToken = (status: number, error: FcmError): boolean => {
  const code = error.errorCode ?? error.status
  return (
    code === 'UNREGISTERED' ||
    status === 404 ||
    (code === 'INVALID_ARGUMENT' && /token/i.test(error.message ?? ''))
  )
}

/** Message for a failed FCM send, with what to change. */
export function describeFcmFailure(response: HttpResponse, applicationId: string): string {
  const error = parseFcmError(response.body)
  const code = error.errorCode ?? error.status
  switch (code) {
    case 'UNREGISTERED':
      return `FCM no longer knows this token (UNREGISTERED): the app was uninstalled or the token rotated. Open the app on the watch, then send again.`
    case 'SENDER_ID_MISMATCH':
      return `The token belongs to another Firebase project than the service account (SENDER_ID_MISMATCH). Use a service account from the project in wearos.googleServicesFile.`
    case 'UNAUTHENTICATED':
    case 'PERMISSION_DENIED':
      return `FCM refused the service account (${code}). Check the key file, and that the Firebase Cloud Messaging API is enabled in the project and the account may send messages.`
    case 'QUOTA_EXCEEDED':
      return 'FCM is rate limiting this project (QUOTA_EXCEEDED). Wait a moment and send again.'
    case 'UNAVAILABLE':
    case 'INTERNAL':
      return `FCM is temporarily unavailable (${code}). Try again later.`
    case 'INVALID_ARGUMENT':
      if (/token/i.test(error.message ?? '')) {
        return `The registration token is not a valid FCM token (INVALID_ARGUMENT). Pass a fresh --token, or open the app on the watch to register ${applicationId} again.`
      }
      return `FCM rejected the message (INVALID_ARGUMENT): ${error.message ?? 'no detail'}.`
    default:
      return `FCM answered ${response.status}${code ? ` ${code}` : ''}${error.message ? `: ${error.message}` : ''}.`
  }
}

/** Exchange the service account for an access token. */
async function fetchAccessToken(
  account: ServiceAccount,
  deps: Pick<PushDeps, 'http' | 'now' | 'timeoutMs'>,
): Promise<string> {
  const http = deps.http ?? defaultHttp
  let assertion: string
  try {
    assertion = createServiceAccountJwt(account, deps.now())
  } catch {
    throw new Error('The service account private_key could not be used to sign (RS256).')
  }
  const form = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  })
  let response: HttpResponse
  try {
    response = await http(
      {
        url: OAUTH_TOKEN_URL,
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
      deps.timeoutMs ?? 15000,
    )
  } catch (error) {
    throw new Error(`Could not reach oauth2.googleapis.com: ${(error as Error).message}`)
  }
  let parsed: { access_token?: unknown; error?: unknown; error_description?: unknown } = {}
  try {
    parsed = JSON.parse(response.body) as typeof parsed
  } catch {
    // reported below
  }
  if (response.status !== 200 || typeof parsed.access_token !== 'string') {
    const reason = typeof parsed.error === 'string' ? parsed.error : `status ${response.status}`
    throw new Error(
      `Google rejected the service account (${reason}). The key may have been revoked or deleted, or this computer's clock is off; create a new key in the Firebase console and check the date.`,
    )
  }
  return parsed.access_token
}

/** Read the FCM token the watch app wrote, over adb, and cache it. */
export async function readFcmTokenFromWatch(
  applicationId: string,
  deps: Pick<PushDeps, 'capture' | 'home' | 'retryDelayMs'>,
): Promise<string> {
  const listed = await deps.capture('adb', ['devices', '-l'])
  if (listed.code !== 0) {
    throw new Error(`No push token found and "adb devices -l" failed. ${NO_FCM_TOKEN_HELP}.`)
  }
  const attached = parseAdbDevices(listed.stdout).filter(device => device.state === 'device')
  let serial: string
  try {
    serial = pickWearTarget(attached, true).serial
  } catch {
    try {
      serial = pickWearTarget(attached, false).serial
    } catch {
      throw new Error(`No watch or emulator is connected over adb. ${NO_FCM_TOKEN_HELP}.`)
    }
  }
  const args = ['-s', serial, 'exec-out', 'run-as', applicationId, 'cat', WEAROS_TOKEN_SOURCE]
  let result = await deps.capture('adb', args, { quiet: true })
  for (let attempt = 1; attempt < COPY_ATTEMPTS && result.code !== 0; attempt++) {
    await new Promise(resolve => setTimeout(resolve, deps.retryDelayMs ?? 2000))
    result = await deps.capture('adb', args, { quiet: true })
  }
  if (result.code !== 0) {
    throw new Error(`Could not read the push token from ${serial}. ${NO_FCM_TOKEN_HELP}.`)
  }
  let info: { token?: unknown; updated?: unknown }
  try {
    info = JSON.parse(result.stdout) as typeof info
  } catch {
    throw new Error(`The push token file on ${serial} is not valid JSON. ${NO_FCM_TOKEN_HELP}.`)
  }
  if (typeof info.token !== 'string' || info.token.trim() === '') {
    throw new Error(`The watch has no push token yet. ${NO_FCM_TOKEN_HELP}.`)
  }
  const token = info.token.trim()
  writeCachedToken(
    deps.home,
    applicationId,
    'production',
    token,
    typeof info.updated === 'number'
      ? new Date(info.updated).toISOString()
      : typeof info.updated === 'string'
        ? info.updated
        : new Date().toISOString(),
  )
  return token
}

async function runFcmPush(
  options: PushOptions,
  message: {
    id: string
    priority: PushPriority
    data?: Record<string, unknown>
    category?: string
  },
  project: { projectDir: string; config: ReturnType<typeof loadConfig> },
  deps: PushDeps,
): Promise<string[]> {
  const { projectDir, config } = project
  const applicationId = wearosApplicationId({
    projectDir,
    config,
    platformDir: path.join(projectDir, 'platforms', 'wearos'),
    plugins: [],
  })
  const input: PushPayloadInput = { title: options.title as string, body: options.body, ...message }

  let token: string
  let fromCache = false
  if (options.token) {
    token = options.token.trim()
  } else {
    const cached = readCache(deps.home)[applicationId]?.production?.token
    if (cached) {
      token = cached
      fromCache = true
    } else {
      token = await readFcmTokenFromWatch(applicationId, deps)
    }
  }

  const sendUrl = (projectId: string): string =>
    `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`

  if (options.dryRun) {
    const body = buildFcmBody(token, input)
    return [
      `POST ${sendUrl('<project_id>')}`,
      'authorization: Bearer <redacted>',
      'content-type: application/json',
      '',
      body,
    ]
  }

  const file = resolveServiceAccountFile(config.push?.fcmServiceAccountPath, projectDir, deps)
  const account = readServiceAccount(file)
  checkProjectMatch(config.wearos?.googleServicesFile, account, projectDir, deps)
  const body = buildFcmBody(token, input)
  const accessToken = await fetchAccessToken(account, deps)
  const http = deps.http ?? defaultHttp
  const send = async (payload: string): Promise<HttpResponse> => {
    try {
      return await http(
        {
          url: sendUrl(account.project_id),
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: payload,
        },
        deps.timeoutMs ?? 15000,
      )
    } catch (error) {
      throw new Error(`Could not reach fcm.googleapis.com: ${(error as Error).message}`)
    }
  }

  let response = await send(body)
  if (
    fromCache &&
    response.status !== 200 &&
    isBadToken(response.status, parseFcmError(response.body))
  ) {
    const fresh = await readFcmTokenFromWatch(applicationId, deps)
    if (fresh !== token) {
      token = fresh
      response = await send(buildFcmBody(token, input))
    }
  }
  if (response.status !== 200) throw new Error(describeFcmFailure(response, applicationId))
  return [`push sent to ${applicationId} (Firebase)`]
}
