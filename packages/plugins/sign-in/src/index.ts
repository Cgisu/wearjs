import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  getPlatform,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  type PluginListenerHandle,
} from '@wearjs/core'
import { SIGN_IN_FAILURES } from './failures'

/**
 * - `platform` — the watch's own account sign-in can run: Sign in with Apple
 *   on watchOS (with `watchos.signInWithApple` set), Google accounts through
 *   Credential Manager on Wear OS
 * - `password` — saved passwords can be offered (Wear OS only)
 * - `web` — an OAuth sign-in page can be opened (on the watch on watchOS,
 *   on the paired phone on Wear OS)
 */
export interface SignInAvailability {
  platform: boolean
  password: boolean
  web: boolean
}

/** What a platform sign-in asks to share besides the account id. */
export type SignInScope = 'email' | 'name'

/**
 * Every {@link SignInScope}. `signInWithPlatform` rejects a `scopes` list that
 * names anything outside it, or names a scope twice, with `INVALID_ARGUMENT`.
 */
export const SIGN_IN_SCOPES: readonly SignInScope[] = ['email', 'name']

export interface PlatformSignInOptions {
  /** Default none. Apple shares them on the first authorization only; Wear OS ignores them. */
  scopes?: SignInScope[]
  /** Written into the id token as given, for the app's server to compare. */
  nonce?: string
  /** The OAuth client id of the app's server; required on Wear OS. */
  googleServerClientId?: string
}

/**
 * - `userId` — Apple's stable user identifier, or the `sub` claim of the
 *   Google id token (read without verifying the token)
 * - `idToken` — a JWT the app's server must verify before trusting it
 * - `authorizationCode` — Apple only, for the server's token exchange
 * - `email`, `name` — on watchOS when requested, on the first
 *   authorization only; on Wear OS whenever the Google account has them
 */
export interface PlatformSignInResult {
  provider: 'apple' | 'google'
  userId: string
  idToken: string
  authorizationCode?: string
  email?: string
  name?: string
}

export type CredentialState = 'authorized' | 'revoked' | 'notFound' | 'transferred'

export interface PasswordCredential {
  username: string
  password: string
}

export interface WebSignInOptions {
  /** The provider's authorization endpoint: https, no fragment, none of the parameters the plugin adds. */
  authorizationUrl: string
  clientId: string
  /** Space-separated OAuth scopes. */
  scope?: string
  /** A custom URL scheme for the redirect; required on watchOS, unused on Wear OS. */
  callbackScheme?: string
}

/**
 * What the app's server needs to exchange the code for tokens: the code,
 * the PKCE verifier and the redirect URI the request used. `state` has
 * already been checked against the request.
 */
export interface WebSignInResult {
  code: string
  codeVerifier: string
  redirectUri: string
  state: string
}

/** The longest `nonce` of `signInWithPlatform`, in characters; a longer one is rejected with `INVALID_ARGUMENT`. */
export const MAX_NONCE_LENGTH = 256
export const MAX_ID_LENGTH = 256
export const MAX_URL_LENGTH = 2048
/** The longest `scope` string of `signInWithWeb`, in characters; a longer one is rejected with `INVALID_ARGUMENT`. */
export const MAX_SCOPE_LENGTH = 1024
/** The longest `callbackScheme` of `signInWithWeb`, in characters; a longer one is rejected with `INVALID_ARGUMENT`. */
export const MAX_SCHEME_LENGTH = 64

/** Query parameters the plugin adds to `authorizationUrl` itself. */
export const RESERVED_PARAMETERS: readonly string[] = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
]

/** Failures {@link DevSignIn.nextFailure} can simulate. */
export type SignInFailure = 'cancelled' | 'noCredential' | 'notSetUp' | 'phoneUnreachable'

const NO_SPACE = /^[^\s]+$/
/** RFC 6749 scope tokens separated by single spaces. */
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]+( [\x21\x23-\x5B\x5D-\x7E]+)*$/
/** RFC 3986 scheme. */
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/
/** https, a host (with an optional port), then a path and query without spaces or a fragment. */
const HTTPS_URL = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?][^\s#]*)?$/

const checkToken = (label: string, value: unknown, max: number): string => {
  if (typeof value !== 'string' || value.length > max || !NO_SPACE.test(value)) {
    invalidArgument(`${label} must be 1 to ${max} characters without spaces`)
  }
  return value
}

interface PlatformArgs {
  scopes: SignInScope[]
  nonce?: string
  googleServerClientId?: string
}

const platformArgs = (options: PlatformSignInOptions | undefined): PlatformArgs => {
  const scopes = options?.scopes === undefined ? [] : options.scopes
  if (
    !Array.isArray(scopes) ||
    scopes.some(
      (scope, index) =>
        SIGN_IN_SCOPES.indexOf(scope as SignInScope) < 0 || scopes.indexOf(scope) !== index,
    )
  ) {
    invalidArgument('SignIn.signInWithPlatform scopes must list email and name, each at most once')
  }
  const args: PlatformArgs = { scopes: scopes.slice() }
  if (options?.nonce !== undefined) {
    args.nonce = checkToken('SignIn.signInWithPlatform nonce', options.nonce, MAX_NONCE_LENGTH)
  }
  if (options?.googleServerClientId !== undefined) {
    args.googleServerClientId = checkToken(
      'SignIn.signInWithPlatform googleServerClientId',
      options.googleServerClientId,
      MAX_ID_LENGTH,
    )
  }
  return args
}

const userIdArg = (options: { userId: string } | undefined): { userId: string } => {
  const userId = options?.userId
  if (typeof userId !== 'string' || userId.length < 1 || userId.length > MAX_ID_LENGTH) {
    invalidArgument(`SignIn.getCredentialState userId must be 1 to ${MAX_ID_LENGTH} characters`)
  }
  return { userId }
}

/** The names of the query parameters of a URL, decoded. */
const queryNames = (url: string): string[] => {
  const start = url.indexOf('?')
  if (start < 0) return []
  return url
    .slice(start + 1)
    .split('&')
    .filter(part => part !== '')
    .map(part => {
      const name = part.split('=')[0].replace(/\+/g, ' ')
      try {
        return decodeURIComponent(name)
      } catch {
        return name
      }
    })
}

interface WebArgs {
  authorizationUrl: string
  clientId: string
  scope?: string
  callbackScheme?: string
}

const webArgs = (options: WebSignInOptions | undefined): WebArgs => {
  const url = options?.authorizationUrl
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || !HTTPS_URL.test(url)) {
    invalidArgument(
      `SignIn.signInWithWeb authorizationUrl must be an https URL without a fragment, at most ${MAX_URL_LENGTH} characters`,
    )
  }
  const names = queryNames(url)
  const taken = RESERVED_PARAMETERS.filter(name => names.indexOf(name) >= 0)
  if (taken.length > 0) {
    invalidArgument(
      `SignIn.signInWithWeb authorizationUrl must not carry ${taken.join(', ')}; the plugin adds them`,
    )
  }
  const args: WebArgs = {
    authorizationUrl: url,
    clientId: checkToken('SignIn.signInWithWeb clientId', options?.clientId, MAX_ID_LENGTH),
  }
  const scope = options?.scope
  if (scope !== undefined) {
    if (typeof scope !== 'string' || scope.length > MAX_SCOPE_LENGTH || !SCOPE.test(scope)) {
      invalidArgument(
        `SignIn.signInWithWeb scope must be OAuth scopes separated by single spaces, at most ${MAX_SCOPE_LENGTH} characters`,
      )
    }
    args.scope = scope
  }
  const scheme = options?.callbackScheme
  if (scheme !== undefined) {
    if (
      typeof scheme !== 'string' ||
      scheme.length > MAX_SCHEME_LENGTH ||
      !SCHEME.test(scheme) ||
      /^https?$/i.test(scheme)
    ) {
      invalidArgument(
        'SignIn.signInWithWeb callbackScheme must be a custom URL scheme such as com.example.app, not http or https',
      )
    }
    args.callbackScheme = scheme
  }
  return args
}

/**
 * Sign-in on the watch: Sign in with Apple and OAuth in a web session on
 * watchOS; Credential Manager (Google accounts, saved passwords) and OAuth
 * with the browser step on the paired phone on Wear OS. The plugin returns
 * credentials to the script and keeps nothing: the app sends them to its
 * server and stores the session it gets back in
 * `@wearjs/plugin-secure-storage`.
 */
export interface SignInPlugin {
  getAvailability(): Promise<SignInAvailability>
  /** Sign in with the watch's own account system. One sign-in at a time. */
  signInWithPlatform(options?: PlatformSignInOptions): Promise<PlatformSignInResult>
  /** Whether an Apple user id is still authorized (watchOS only). */
  getCredentialState(options: { userId: string }): Promise<{ state: CredentialState }>
  /** A saved password, chosen by the user (Wear OS only). */
  signInWithPassword(): Promise<PasswordCredential>
  /** OAuth 2 authorization code with PKCE (S256); the app's server exchanges the code. */
  signInWithWeb(options: WebSignInOptions): Promise<WebSignInResult>
  /** Forget the platform's sign-in state (Wear OS; watchOS keeps none); the app removes its own stored session. */
  signOut(): Promise<void>
  /** Subscribe to an event; await the handle and call `remove()` to stop. */
  addListener<E extends SignInEvent>(
    event: E,
    listener: (data: SignInEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/**
 * Events, with what each delivers: `revoked` — the user stopped using Sign
 * in with Apple with this app (watchOS), with no data.
 */
export interface SignInEvents {
  revoked: Record<string, never>
}

/** The name of a {@link SignInEvents} event. */
export type SignInEvent = keyof SignInEvents

const checkEvent = (event: unknown): SignInEvent => {
  if (event !== 'revoked') invalidArgument('SignIn.addListener needs revoked')
  return event as SignInEvent
}

/** Calls that carry credentials stay out of developer-tools events. */
const SECRET = { redact: true }

/** Watch implementation: bridge calls and events handled by the shell. */
class BridgeSignIn implements SignInPlugin {
  private native = createBridgePlugin('SignIn')

  getAvailability(): Promise<SignInAvailability> {
    return this.native.call<SignInAvailability>('getAvailability')
  }

  async signInWithPlatform(options?: PlatformSignInOptions): Promise<PlatformSignInResult> {
    const args = platformArgs(options)
    if (getPlatform() === 'wearos' && args.googleServerClientId === undefined) {
      throw SIGN_IN_FAILURES.error('needsGoogleServerClientId')
    }
    return this.native.call<PlatformSignInResult>('signInWithPlatform', args, SECRET)
  }

  async getCredentialState(options: { userId: string }): Promise<{ state: CredentialState }> {
    const args = userIdArg(options)
    return this.native.call('getCredentialState', args, SECRET)
  }

  signInWithPassword(): Promise<PasswordCredential> {
    return this.native.call<PasswordCredential>('signInWithPassword', {}, SECRET)
  }

  async signInWithWeb(options: WebSignInOptions): Promise<WebSignInResult> {
    const args = webArgs(options)
    if (getPlatform() === 'watchos' && args.callbackScheme === undefined) {
      throw SIGN_IN_FAILURES.error('needsCallbackScheme')
    }
    return this.native.call<WebSignInResult>('signInWithWeb', args, SECRET)
  }

  async signOut(): Promise<void> {
    await this.native.call('signOut')
  }

  async addListener<E extends SignInEvent>(
    event: E,
    listener: (data: SignInEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.native.on(checkEvent(event), () => listener({} as SignInEvents[E]))
  }
}

/**
 * Dev fallback: every sign-in succeeds at once with the results set on the
 * instance, unless {@link DevSignIn.nextFailure} names a failure for the
 * next call. {@link DevSignIn.emit} delivers `revoked`.
 */
export class DevSignIn implements SignInPlugin {
  availability: SignInAvailability = { platform: true, password: true, web: true }
  /** Returned by signInWithPlatform; `email` and `name` only when their scope is requested. */
  platformResult: PlatformSignInResult = {
    provider: 'apple',
    userId: 'dev-user',
    idToken: 'dev-id-token',
    authorizationCode: 'dev-authorization-code',
    email: 'dev@example.com',
    name: 'Dev User',
  }
  /** Returned by signInWithPassword; null rejects as no saved credential. */
  passwordResult: PasswordCredential | null = { username: 'dev@example.com', password: 'dev' }
  /** The code signInWithWeb returns. */
  webCode = 'dev-code'
  credentialState: CredentialState = 'authorized'
  /** The next sign-in call rejects with this failure, then it is cleared. */
  nextFailure: SignInFailure | undefined
  /** How often signOut was called. */
  signOuts = 0
  private events = new EventEmitter()

  async getAvailability(): Promise<SignInAvailability> {
    return { ...this.availability }
  }

  private fail(method: string): void {
    const failure = this.nextFailure
    if (failure === undefined) return
    this.nextFailure = undefined
    throw SIGN_IN_FAILURES.error(failure, { method })
  }

  async signInWithPlatform(options?: PlatformSignInOptions): Promise<PlatformSignInResult> {
    const args = platformArgs(options)
    this.fail('signInWithPlatform')
    const result: PlatformSignInResult = { ...this.platformResult }
    if (args.scopes.indexOf('email') < 0) delete result.email
    if (args.scopes.indexOf('name') < 0) delete result.name
    return result
  }

  async getCredentialState(options: { userId: string }): Promise<{ state: CredentialState }> {
    userIdArg(options)
    return { state: this.credentialState }
  }

  async signInWithPassword(): Promise<PasswordCredential> {
    this.fail('signInWithPassword')
    if (this.passwordResult === null) {
      throw SIGN_IN_FAILURES.error('noCredential', { method: 'signInWithPassword' })
    }
    return { ...this.passwordResult }
  }

  async signInWithWeb(options: WebSignInOptions): Promise<WebSignInResult> {
    const args = webArgs(options)
    this.fail('signInWithWeb')
    return {
      code: this.webCode,
      codeVerifier: 'dev-code-verifier',
      redirectUri: `${args.callbackScheme ?? 'wearjs-dev'}:/oauth`,
      state: 'dev-state',
    }
  }

  async signOut(): Promise<void> {
    this.signOuts++
  }

  async addListener<E extends SignInEvent>(
    event: E,
    listener: (data: SignInEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(checkEvent(event), () => listener({} as SignInEvents[E]))
  }

  /** Simulate an event in dev/tests. */
  emit(event: SignInEvent): void {
    if (event === 'revoked') this.credentialState = 'revoked'
    this.events.emit(checkEvent(event), {})
  }
}

export { BridgeSignIn }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `SignIn` plugin: {@link BridgeSignIn} on watchOS and Wear OS, {@link DevSignIn} in development. */
export const SignIn = registerPlugin<SignInPlugin>(
  'SignIn',
  {
    watchos: () => new BridgeSignIn(),
    wearos: () => new BridgeSignIn(),
    // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
    dev:
      typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
        ? () => {
            const signIn = new DevSignIn()
            // Events the developer tools send reach the fallback as native events reach a watch.
            onDevPluginEvent('SignIn', event => {
              if (event === 'revoked') signIn.emit('revoked')
            })
            return signIn
          }
        : undefined,
  },
  // Credentials stay out of the developer tools, as `redact` keeps them out on a watch.
  {
    redact: ['signInWithPlatform', 'getCredentialState', 'signInWithPassword', 'signInWithWeb'],
  },
)

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: SIGN_IN_FAILURES,
    capability: 'signIn',
  })
}

export { SIGN_IN_FAILURES }
