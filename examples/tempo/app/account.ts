// An optional account. A guest uses every feature; an account sends each
// finished run to the app's server. The watch never trusts a credential on
// its own: the server verifies it and answers with the app's session, which
// is kept in secure storage and never in a store or in app state.
import { getPlatform } from '@wearjs/core'
import { HAS_ACCOUNTS } from './build'
import { account, history, type AccountState, type RunRecord } from './stores'
import { codeOf, isDisabled, messageOf } from './errors'

/**
 * The app's server and the sign-in providers. Replace these with your own:
 * SETUP.md lists what each one needs, and the hosts go in `network.allow`.
 */
export const SERVER = {
  /** Verifies a credential and answers `{ session, name? }`. */
  sessionUrl: 'https://api.example.com/watch/session',
  /** Receives a finished run, with the session as a bearer token. */
  runsUrl: 'https://api.example.com/watch/runs',
  /** Wear OS: the OAuth client id of the server (a web client id) for Google accounts. */
  googleServerClientId: 'SERVER_CLIENT_ID.apps.googleusercontent.com',
  /** OAuth with PKCE: on the watch on watchOS, on the phone on Wear OS. */
  web: {
    authorizationUrl: 'https://auth.example.com/authorize',
    clientId: 'tempo-watch',
    scope: 'openid profile',
    callbackScheme: 'com.example.tempo',
  },
}

/**
 * The plugins of the account, loaded when the app first needs one. A build
 * without accounts loads neither, and can leave out their packages: in a `try`,
 * the bundler accepts a package that is not installed.
 */
async function plugins() {
  try {
    const { SignIn, SIGN_IN_FAILURES } = await import('@wearjs/plugin-sign-in')
    const { SecureStorage } = await import('@wearjs/plugin-secure-storage')
    return { SignIn, SIGN_IN_FAILURES, SecureStorage }
  } catch (error) {
    throw new Error(`the account's plugins did not load: ${messageOf(error)}`)
  }
}

const ACCOUNT_KEY = 'tempo.account'

interface SavedAccount {
  session: string
  name: string
  provider: AccountState['provider']
  userId: string
}

/** The preview has no server: a marked stand-in session lets it show both states. */
const isPreview = (): boolean => getPlatform() === 'dev'

async function readSaved(): Promise<SavedAccount | undefined> {
  const { SecureStorage } = await plugins()
  const { value } = await SecureStorage.get({ key: ACCOUNT_KEY })
  if (!value) return undefined
  const saved = JSON.parse(value)
  return saved && typeof saved.session === 'string' ? (saved as SavedAccount) : undefined
}

/** At start: signed in with the saved session, or a guest. */
export async function restoreAccount(): Promise<void> {
  if (!HAS_ACCOUNTS) return
  try {
    const saved = await readSaved()
    if (!saved) {
      account.actions.update({ status: 'guest' })
      return
    }
    account.actions.update({ status: 'signedIn', name: saved.name, provider: saved.provider })
  } catch (error) {
    // Secure storage is off in this build, or the value no longer decrypts.
    account.actions.update({ status: 'guest' })
    if (!isDisabled(error)) console.warn(`account: ${messageOf(error)}`)
    return
  }
  recheckAccount()
}

/** Run when the app returns to the front: a revoked Apple ID signs the user out. */
export function recheckAccount(): void {
  if (!HAS_ACCOUNTS) return
  readSaved()
    .then(saved => (saved ? checkAppleCredential(saved) : undefined))
    .catch(error => console.warn(`account: ${messageOf(error)}`))
}

let listening = false

/**
 * watchOS only: the user can stop using Sign in with Apple with this app in
 * the iPhone's settings. `getCredentialState` rejects on Wear OS, so it is
 * asked only for an Apple account.
 */
async function checkAppleCredential(saved: SavedAccount): Promise<void> {
  if (saved.provider !== 'apple' || isPreview()) return
  const { SignIn } = await plugins()
  const { state } = await SignIn.getCredentialState({ userId: saved.userId })
  if (state !== 'authorized') await signOut()
  if (!listening) {
    listening = true
    await SignIn.addListener('revoked', () => {
      signOut().catch(error => console.warn(messageOf(error)))
    })
  }
}

/** Which ways to sign in this watch offers. */
export async function checkMethods(): Promise<void> {
  try {
    const { SignIn } = await plugins()
    const { platform, web } = await SignIn.getAvailability()
    account.actions.update({ methods: { platform, web }, error: '' })
  } catch (error) {
    account.actions.update({
      methods: { platform: false, web: false },
      error: isDisabled(error) ? 'Sign-in is off in this build.' : 'Sign-in is not available.',
    })
  }
}

/** The label of the platform's own sign-in. */
export const platformLabel = (): string =>
  getPlatform() === 'wearos' ? 'Sign in with Google' : 'Sign in with Apple'

/** The label of the web sign-in: Wear OS opens the page on the phone. */
export const webLabel = (): string =>
  getPlatform() === 'wearos' ? 'Sign in on phone' : 'Sign in with a web account'

/** What the user reads after a failed sign-in; nothing when they closed the sheet. */
async function failureText(error: unknown, method: string): Promise<string> {
  if (codeOf(error) === 'CANCELLED') return ''
  const message = messageOf(error)
  const { SIGN_IN_FAILURES } = await plugins()
  const is = (id: 'notSetUp' | 'phoneUnreachable' | 'inProgress' | 'needsGoogleServerClientId') =>
    message === SIGN_IN_FAILURES.error(id, { method }).message
  if (is('notSetUp')) return 'Sign in with Apple is not set up.'
  if (is('phoneUnreachable')) return 'The phone is not reachable.'
  if (is('inProgress')) return 'A sign-in is already open.'
  if (is('needsGoogleServerClientId')) return 'Google sign-in is not set up.'
  console.warn(`sign-in: ${message}`)
  return 'Sign-in failed. Try again.'
}

/** Hand a credential to the server; it answers with the app's own session. */
async function exchange(credential: object): Promise<{ session: string; name?: string }> {
  if (isPreview()) return { session: 'preview-session-not-verified' }
  const response = await fetch(SERVER.sessionUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credential),
  })
  if (!response.ok) throw new Error(`the server answered ${response.status}`)
  return response.json()
}

export async function signIn(kind: 'platform' | 'web'): Promise<void> {
  if (account.getState().busy) return
  account.actions.update({ busy: true, error: '' })
  const method = kind === 'platform' ? 'signInWithPlatform' : 'signInWithWeb'
  try {
    const { SignIn, SecureStorage } = await plugins()
    let saved: SavedAccount
    if (kind === 'platform') {
      const credential = await SignIn.signInWithPlatform({
        scopes: ['name'],
        googleServerClientId: SERVER.googleServerClientId,
      })
      const { session, name } = await exchange(credential)
      saved = {
        session,
        name: name ?? credential.name ?? '',
        provider: credential.provider,
        userId: credential.userId,
      }
    } else {
      const grant = await SignIn.signInWithWeb(SERVER.web)
      const { session, name } = await exchange(grant)
      saved = { session, name: name ?? '', provider: 'web', userId: '' }
    }
    await SecureStorage.set({ key: ACCOUNT_KEY, value: JSON.stringify(saved) })
    account.actions.update({
      status: 'signedIn',
      name: saved.name,
      provider: saved.provider,
      busy: false,
    })
  } catch (error) {
    account.actions.update({ busy: false, error: await failureText(error, method) })
  }
}

export async function signOut(): Promise<void> {
  account.actions.update({ status: 'guest', name: '', provider: '' })
  const { SignIn, SecureStorage } = await plugins()
  await SignIn.signOut().catch(error => console.warn(`sign-out: ${messageOf(error)}`))
  await SecureStorage.remove({ key: ACCOUNT_KEY }).catch(error =>
    console.warn(`sign-out: ${messageOf(error)}`),
  )
}

/** Send a finished run to the account. A guest's runs stay on the watch. */
export async function sendRun(record: RunRecord): Promise<void> {
  if (!HAS_ACCOUNTS || account.getState().status !== 'signedIn') return
  const saved = await readSaved().catch(() => undefined)
  if (!saved) return
  if (isPreview()) {
    console.info('preview: the run stays here, there is no server to send it to')
    return
  }
  history.actions.markSync(record.id, 'sending')
  try {
    const response = await fetch(SERVER.runsUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${saved.session}` },
      body: JSON.stringify(record),
    })
    history.actions.markSync(record.id, response.ok ? 'sent' : 'failed')
  } catch (error) {
    history.actions.markSync(record.id, 'failed')
    console.warn(`send run: ${messageOf(error)}`)
  }
}
