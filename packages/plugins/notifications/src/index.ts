import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  submitDevOpen,
  utf8Length,
  type PermissionState,
  type PluginListenerHandle,
} from '@wearjs/core'
import { NOTIFICATIONS_FAILURES } from './failures'

/**
 * How a notification interrupts: `low` is delivered quietly (watchOS
 * passive level, Wear OS low-importance channel), `default` makes a sound,
 * and `high` is time sensitive on watchOS (it breaks through Focus) and
 * goes to the high-importance channel on Wear OS.
 */
export type NotificationPriority = 'low' | 'default' | 'high'

/**
 * The screen to open the app at when the notification or one of its buttons
 * is chosen: an open request with the source `notification`. The screen must
 * declare `open`, which checks `params` as they arrive.
 */
export interface NotificationOpen {
  /** A screen id of the app's routes, at most 64 characters. */
  route: string
  /** The raw params the screen's `open` checks: a JSON object of at most {@link MAX_DATA_BYTES}. */
  params?: Record<string, unknown>
}

/** A button on the notification. Choosing it opens the app. */
export interface NotificationAction {
  /** Reported as `actionId`; letters, digits, `.`, `_` and `-`, at most 64. Not `tap`. */
  id: string
  title: string
  /** The screen this button opens; without it, the notification's `open`. */
  open?: NotificationOpen
}

/** A day of the week in a {@link NotificationRepeat}. */
export type NotificationWeekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'

/** A time of the day, in the watch's own time zone, at which a notification shows again and again. */
export interface NotificationRepeat {
  /** 0 to 23. */
  hour: number
  /** 0 to 59; default 0. */
  minute?: number
  /** The days it shows on, at least one; without it, every day. */
  weekdays?: NotificationWeekday[]
}

/** A notification as the app schedules it. */
export interface LocalNotification {
  /**
   * The app's id: letters, digits, `.`, `_` and `-`, at most 64 characters.
   * Scheduling an id again replaces the earlier notification.
   */
  id: string
  title: string
  body?: string
  /**
   * When to show it, in epoch milliseconds. Omitted or in the past: now.
   * Never earlier; on Wear OS the system may deliver it later, within the
   * window it gives inexact alarms.
   */
  at?: number
  /**
   * Show it at a time of the day, every day or on some weekdays, until it is
   * cancelled or scheduled again without `repeat`. Not together with `at`.
   */
  repeat?: NotificationRepeat
  /** Default `default`. */
  priority?: NotificationPriority
  /** Up to {@link MAX_ACTIONS} buttons. */
  actions?: NotificationAction[]
  /** Handed back with the chosen action: a JSON object of at most {@link MAX_DATA_BYTES}. */
  data?: Record<string, unknown>
  /** The screen a tap on the notification opens, and a button without its own `open`. */
  open?: NotificationOpen
}

/** A notification as the shell keeps it: every field present. */
export interface ScheduledNotification {
  id: string
  title: string
  body: string
  /**
   * Epoch milliseconds; 0 for "now". With `repeat`, `getPending` reports the
   * next time it shows.
   */
  at: number
  /** Present when the notification repeats. `weekdays` is empty for every day, else in the order of the week from Sunday. */
  repeat?: Required<NotificationRepeat>
  priority: NotificationPriority
  actions: NotificationAction[]
  data: Record<string, unknown>
  /** Present when the notification names a screen to open. */
  open?: NotificationOpen
}

/** What the user chose. A plain tap on the notification is `actionId: 'tap'`. */
export interface NotificationActionEvent {
  id: string
  actionId: string
  data: Record<string, unknown>
}

/**
 * The options of `registerForPush`. `categories` names the sets of buttons a
 * pushed notification can show: a push that names one of them in
 * `wearjs.category` (and in `aps.category` on APNs) shows its buttons.
 */
export interface PushOptions {
  /**
   * Category names (letters, digits, `.`, `_` and `-`, at most 64, not
   * starting with `wearjs.`) and the buttons of each, 1 to
   * {@link MAX_ACTIONS}. Up to {@link MAX_PUSH_CATEGORIES}. A call with
   * `categories` replaces the ones registered before; a call without it
   * leaves them.
   */
  categories?: Record<string, NotificationAction[]>
}

/** What `registerForPush` resolves with: the device token and where it is valid. */
export interface PushRegistration {
  /** The device token as lowercase hex (APNs, watchOS) or the registration token (FCM, Wear OS). */
  token: string
  platform: 'apns' | 'fcm'
  /** Which push service environment the token belongs to. */
  environment: 'development' | 'production'
}

/** The state of a permission; the same as `PermissionState` of @wearjs/core. */
export type { PermissionState }

/** `display`: whether the app may show notifications. */
export interface NotificationPermission {
  display: PermissionState
}

/** Events, with what each delivers: `action` — the user tapped a notification or chose one of its actions. */
export interface NotificationsEvents {
  action: NotificationActionEvent
}

/** The name of a {@link NotificationsEvents} event. */
export type NotificationsEvent = keyof NotificationsEvents

/**
 * The most notifications an app may have pending at once, on every platform.
 * One that repeats on some weekdays counts once for each of them, since
 * the watchOS shell makes one request for each weekday.
 */
export const MAX_PENDING = 64
/**
 * The most action buttons on one notification. `schedule` rejects a
 * notification with more with `INVALID_ARGUMENT`.
 */
export const MAX_ACTIONS = 3
/** The largest `data`, in bytes of its UTF-8 JSON. */
export const MAX_DATA_BYTES = 4096
/** The most categories `registerForPush` takes. */
export const MAX_PUSH_CATEGORIES = 16

const ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/
const PRIORITIES: NotificationPriority[] = ['low', 'default', 'high']
/** In the order of `Date.getDay()`. */
const WEEKDAYS: NotificationWeekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Rejects a call with `INVALID_ARGUMENT` and a message that names it. */
type Failure = (detail: string) => never

const failIn =
  (method: string): Failure =>
  detail =>
    invalidArgument(`Notifications.${method} failed: ${detail}`)

const fail = failIn('schedule')

/**
 * Checks one notification and fills in the defaults, so every shell
 * receives the same complete shape and app code gets the same errors on
 * every platform.
 */
export const normalizeNotification = (value: unknown): ScheduledNotification => {
  if (!isObject(value)) return fail('each notification must be an object')
  const { id, title, body, at, repeat, priority, actions, data, open } =
    value as Partial<LocalNotification>
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    return fail(`the id ${JSON.stringify(id)} must be 1 to 64 letters, digits, '.', '_' or '-'`)
  }
  if (typeof title !== 'string' || title.length === 0) {
    return fail(`notification ${id} needs a title`)
  }
  if (body !== undefined && typeof body !== 'string') {
    return fail(`the body of notification ${id} must be a string`)
  }
  if (at !== undefined && (typeof at !== 'number' || !isFinite(at))) {
    return fail(`the time of notification ${id} must be epoch milliseconds`)
  }
  if (repeat !== undefined && at !== undefined) {
    return fail(`notification ${id} has both at and repeat`)
  }
  if (priority !== undefined && PRIORITIES.indexOf(priority) < 0) {
    return fail(`the priority of notification ${id} must be low, default or high`)
  }
  const buttons: NotificationAction[] =
    actions === undefined ? [] : checkActions(actions, `notification ${id}`, fail)
  if (data !== undefined) {
    if (!isObject(data)) return fail(`the data of notification ${id} must be a JSON object`)
    const size = utf8Length(JSON.stringify(data))
    if (size > MAX_DATA_BYTES) {
      return fail(
        `the data of notification ${id} is ${size} bytes as JSON; the limit is ${MAX_DATA_BYTES}`,
      )
    }
  }
  const shaped: ScheduledNotification = {
    id,
    title,
    body: body ?? '',
    at: at !== undefined && at > 0 ? Math.floor(at) : 0,
    priority: priority ?? 'default',
    actions: buttons,
    data: data ?? {},
  }
  if (repeat !== undefined) shaped.repeat = checkRepeat(repeat, id)
  if (open !== undefined) shaped.open = checkOpen(open, `the open of notification ${id}`)
  return shaped
}

const isWhole = (value: unknown, max: number): value is number =>
  typeof value === 'number' && value >= 0 && value <= max && Math.floor(value) === value

/** Checks the `repeat` of a notification: a time of the day, and the weekdays sorted, each once, none for all seven. */
const checkRepeat = (value: unknown, id: string): Required<NotificationRepeat> => {
  const what = `the repeat of notification ${id}`
  if (!isObject(value)) return fail(`${what} must be an object`)
  const { hour, minute, weekdays } = value as Partial<NotificationRepeat>
  if (!isWhole(hour, 23)) return fail(`${what} needs an hour from 0 to 23`)
  if (minute !== undefined && !isWhole(minute, 59)) {
    return fail(`the minute in ${what} must be from 0 to 59`)
  }
  let days: NotificationWeekday[] = []
  if (weekdays !== undefined) {
    if (
      !Array.isArray(weekdays) ||
      weekdays.length === 0 ||
      weekdays.some(day => WEEKDAYS.indexOf(day) < 0)
    ) {
      return fail(`the weekdays in ${what} must be a non-empty list of ${WEEKDAYS.join(', ')}`)
    }
    days = WEEKDAYS.filter(day => weekdays.indexOf(day) >= 0)
    if (days.length === WEEKDAYS.length) days = []
  }
  return { hour, minute: minute ?? 0, weekdays: days }
}

/** The places a notification takes of {@link MAX_PENDING}. */
const slotsOf = (notification: ScheduledNotification): number =>
  Math.max(1, notification.repeat?.weekdays.length ?? 0)

const countSlots = (notifications: ScheduledNotification[]): number =>
  notifications.reduce((sum, notification) => sum + slotsOf(notification), 0)

/**
 * The first time after `after` (epoch milliseconds) that `repeat` names, in
 * the time zone of the machine; the Wear OS shell computes the same one. A
 * time the clocks skip comes later by the length of the gap, and one they
 * show twice is taken the first time.
 */
export const nextRepeat = (repeat: Required<NotificationRepeat>, after: number): number => {
  const from = new Date(after)
  for (let day = 0; ; day++) {
    const date = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate() + day,
      repeat.hour,
      repeat.minute,
    )
    const named =
      repeat.weekdays.length === 0 || repeat.weekdays.indexOf(WEEKDAYS[date.getDay()]!) >= 0
    if (named && date.getTime() > after) return date.getTime()
  }
}

/**
 * Checks the buttons of a notification or of a push category (`owner` names
 * it in the messages): at most {@link MAX_ACTIONS}, each id once and not `tap`.
 */
const checkActions = (actions: unknown, owner: string, fail: Failure): NotificationAction[] => {
  if (!Array.isArray(actions)) return fail(`the actions of ${owner} must be a list`)
  if (actions.length > MAX_ACTIONS) {
    return fail(`${owner} has ${actions.length} actions; the limit is ${MAX_ACTIONS}`)
  }
  const buttons: NotificationAction[] = []
  for (const action of actions) {
    if (
      !isObject(action) ||
      typeof action.id !== 'string' ||
      !ID_PATTERN.test(action.id) ||
      action.id === 'tap'
    ) {
      return fail(
        `an action id of ${owner} must be 1 to 64 letters, digits, '.', '_' or '-', and not 'tap'`,
      )
    }
    if (typeof action.title !== 'string' || action.title.length === 0) {
      return fail(`action ${action.id} of ${owner} needs a title`)
    }
    if (buttons.some(button => button.id === action.id)) {
      return fail(`${owner} has the action ${action.id} twice`)
    }
    const button: NotificationAction = { id: action.id, title: action.title }
    if (action.open !== undefined) {
      button.open = checkOpen(action.open, `the open of action ${action.id} of ${owner}`, fail)
    }
    buttons.push(button)
  }
  return buttons
}

/** A push category as the shells receive it. */
export interface PushCategory {
  name: string
  actions: NotificationAction[]
}

/**
 * Checks the options of `registerForPush`; `categories` is absent when the
 * call leaves the registered ones as they are.
 */
export const normalizePushOptions = (options: unknown): { categories?: PushCategory[] } => {
  if (options === undefined) return {}
  const fail = failIn('registerForPush')
  if (!isObject(options)) return fail('the options must be an object')
  const { categories } = options as PushOptions
  if (categories === undefined) return {}
  if (!isObject(categories)) {
    return fail('the categories must be an object of category names and their actions')
  }
  const names = Object.keys(categories)
  if (names.length > MAX_PUSH_CATEGORIES) {
    return fail(`there are ${names.length} categories; the limit is ${MAX_PUSH_CATEGORIES}`)
  }
  return {
    categories: names.map(name => {
      if (!ID_PATTERN.test(name) || name.indexOf('wearjs.') === 0) {
        return fail(
          `the category name ${JSON.stringify(name)} must be 1 to 64 letters, digits, '.', '_' or '-', and not start with wearjs.`,
        )
      }
      const actions = checkActions(categories[name], `category ${name}`, fail)
      if (actions.length === 0) return fail(`category ${name} needs at least one action`)
      return { name, actions }
    }),
  }
}

/** Checks the `open` of a notification or of a button: a route, and params within the limit. */
const checkOpen = (
  value: unknown,
  what: string,
  fail: Failure = failIn('schedule'),
): NotificationOpen => {
  if (!isObject(value) || typeof value.route !== 'string' || !/^.{1,64}$/.test(value.route)) {
    return fail(`${what} needs a route of 1 to 64 characters`)
  }
  const { route, params } = value as { route: string; params?: unknown }
  if (params === undefined) return { route }
  if (!isObject(params)) return fail(`the params of ${what} must be a JSON object`)
  const size = utf8Length(JSON.stringify(params))
  if (size > MAX_DATA_BYTES) {
    return fail(`the params of ${what} are ${size} bytes as JSON; the limit is ${MAX_DATA_BYTES}`)
  }
  return { route, params }
}

/** Checks a `schedule` call: a non-empty list, ids unique within it. */
const normalizeSchedule = (options: unknown): ScheduledNotification[] => {
  const list = isObject(options) ? options.notifications : undefined
  if (!Array.isArray(list) || list.length === 0) {
    return fail('it needs a non-empty list of notifications')
  }
  const notifications = list.map(normalizeNotification)
  if (countSlots(notifications) > MAX_PENDING) throw NOTIFICATIONS_FAILURES.error('pendingLimit')
  const seen: Record<string, true> = {}
  for (const notification of notifications) {
    if (seen[notification.id]) return fail(`the id ${notification.id} appears twice`)
    seen[notification.id] = true
  }
  return notifications
}

const checkIds = (options: unknown): string[] => {
  const ids = isObject(options) ? options.ids : undefined
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
    invalidArgument('Notifications.cancel needs a list of ids')
  }
  return ids as string[]
}

const checkEvent = (event: unknown): NotificationsEvent => {
  if (event !== 'action') {
    invalidArgument(`Notifications has no event ${String(event)}`, {
      plugin: 'Notifications',
      method: 'addListener',
    })
  }
  return event as NotificationsEvent
}

/**
 * Local notifications: UserNotifications on watchOS
 * and NotificationManager with alarms on Wear OS. The system draws the
 * notification; the script supplies its content and receives the action the
 * user chose, while the app runs or when it opens for that action.
 */
export interface NotificationsPlugin {
  /** Whether the app may show notifications; `prompt` until the user was asked. */
  checkPermissions(): Promise<NotificationPermission>
  /** Ask the user (once); resolves with the answer and never rejects on denial. */
  requestPermissions(): Promise<NotificationPermission>
  /**
   * Show notifications now or at `at`. Resolves with their ids once the
   * system has them. Rejects on an invalid notification and when more than
   * {@link MAX_PENDING} would be pending.
   */
  schedule(options: { notifications: LocalNotification[] }): Promise<{ ids: string[] }>
  /** Remove pending notifications and ones on screen, by id. Unknown ids are ignored. */
  cancel(options: { ids: string[] }): Promise<void>
  /** The notifications scheduled for later that have not been shown yet, and the ones that repeat, earliest first. */
  getPending(): Promise<{ notifications: ScheduledNotification[] }>
  /**
   * Register for remote push and resolve with the device token. The first
   * registration after an install can take minutes, so register at each
   * start and send the token to whoever sends pushes. Without notification
   * permission, alert pushes arrive silently: ask with `requestPermissions`
   * first. Needs `capabilities.push`; rejects when it is off. `categories`
   * registers the buttons pushes can show, also when no token comes.
   */
  registerForPush(options?: PushOptions): Promise<PushRegistration>
  /**
   * Subscribe to `action`. A tap or action that opened the app is delivered
   * once the first listener is added.
   */
  addListener<E extends NotificationsEvent>(
    event: E,
    listener: (data: NotificationsEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

type ActionListener = (event: NotificationActionEvent) => void

/**
 * Watch implementation. The shell holds chosen actions until the script
 * takes them with `takeActions`: once an `action` listener exists, and on
 * each internal `actions` event the shell emits when another one arrives.
 */
class BridgeNotifications implements NotificationsPlugin {
  private native = createBridgePlugin('Notifications')
  private listeners: ActionListener[] = []
  private watching: PluginListenerHandle | undefined
  private queue = this.native.pullQueue<NotificationActionEvent>({
    take: () =>
      this.native
        .call<{ actions?: NotificationActionEvent[] }>('takeActions')
        .then(result => result?.actions),
    listeners: () => this.listeners,
    context: 'Notifications actions',
    listenerContext: 'Notifications action listener',
  })

  checkPermissions(): Promise<NotificationPermission> {
    return this.native.call<NotificationPermission>('checkPermissions')
  }

  requestPermissions(): Promise<NotificationPermission> {
    return this.native.call<NotificationPermission>('requestPermissions')
  }

  async schedule(options: { notifications: LocalNotification[] }): Promise<{ ids: string[] }> {
    const notifications = normalizeSchedule(options)
    return this.native.call<{ ids: string[] }>('schedule', { notifications })
  }

  async cancel(options: { ids: string[] }): Promise<void> {
    const ids = checkIds(options)
    await this.native.call('cancel', { ids })
  }

  getPending(): Promise<{ notifications: ScheduledNotification[] }> {
    return this.native.call<{ notifications: ScheduledNotification[] }>('getPending')
  }

  async registerForPush(options?: PushOptions): Promise<PushRegistration> {
    return this.native.call<PushRegistration>('registerForPush', normalizePushOptions(options))
  }

  async addListener<E extends NotificationsEvent>(
    event: E,
    listener: (data: NotificationsEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    checkEvent(event)
    const actionListener = listener as ActionListener
    this.listeners.push(actionListener)
    if (!this.watching) {
      this.watching = this.native.on('actions', () => this.queue.pull())
    }
    this.queue.pull()
    let removed = false
    return {
      remove: () => {
        if (removed) return
        removed = true
        this.listeners = this.listeners.filter(entry => entry !== actionListener)
      },
    }
  }
}

/**
 * Dev fallback: notifications are recorded, scheduled ones stay pending
 * until {@link DevNotifications.deliver}, and {@link DevNotifications.choose}
 * simulates the user's tap or action. Permission starts at `prompt` and
 * becomes `granted` on request.
 */
export class DevNotifications implements NotificationsPlugin {
  /** Everything shown, in order. */
  shown: ScheduledNotification[] = []
  permission: PermissionState = 'prompt'
  /** What `registerForPush` resolves with; set it to simulate another token. */
  pushRegistration: PushRegistration = {
    token: 'dev-push-token',
    platform: 'apns',
    environment: 'development',
  }
  /** The categories of the last `registerForPush` that named any, by name. */
  pushCategories: Record<string, NotificationAction[]> = {}
  private pending: ScheduledNotification[] = []
  private events = new EventEmitter()

  constructor(private now: () => number = () => Date.now()) {}

  async checkPermissions(): Promise<NotificationPermission> {
    return { display: this.permission }
  }

  async requestPermissions(): Promise<NotificationPermission> {
    if (this.permission === 'prompt') this.permission = 'granted'
    return { display: this.permission }
  }

  async schedule(options: { notifications: LocalNotification[] }): Promise<{ ids: string[] }> {
    const notifications = normalizeSchedule(options)
    const ids = notifications.map(notification => notification.id)
    const kept = this.pending.filter(entry => ids.indexOf(entry.id) < 0)
    const now = this.now()
    const later = notifications
      .map(notification => DevNotifications.next(notification, now))
      .filter(notification => notification.at > now)
    if (countSlots(kept) + countSlots(later) > MAX_PENDING) {
      throw NOTIFICATIONS_FAILURES.error('pendingLimit')
    }
    this.pending = kept.concat(later).sort((a, b) => a.at - b.at)
    for (const notification of notifications) {
      if (!notification.repeat && notification.at <= now) this.shown.push(notification)
    }
    return { ids }
  }

  async cancel(options: { ids: string[] }): Promise<void> {
    const ids = checkIds(options)
    this.pending = this.pending.filter(entry => ids.indexOf(entry.id) < 0)
  }

  async getPending(): Promise<{ notifications: ScheduledNotification[] }> {
    return { notifications: this.pending.slice() }
  }

  async registerForPush(options?: PushOptions): Promise<PushRegistration> {
    const { categories } = normalizePushOptions(options)
    if (categories) {
      this.pushCategories = {}
      for (const category of categories) this.pushCategories[category.name] = category.actions
    }
    return { ...this.pushRegistration }
  }

  /**
   * Simulates a pushed notification as the shells show one: the buttons of
   * the category it names, none for a category not registered.
   */
  receivePush(push: {
    id: string
    title: string
    body?: string
    priority?: NotificationPriority
    data?: Record<string, unknown>
    open?: NotificationOpen
    category?: string
  }): void {
    const actions = (push.category !== undefined && this.pushCategories[push.category]) || []
    const notification: ScheduledNotification = {
      id: push.id,
      title: push.title,
      body: push.body ?? '',
      at: 0,
      priority: push.priority ?? 'default',
      actions: actions.slice(),
      data: push.data ?? {},
    }
    if (push.open) notification.open = push.open
    this.shown.push(notification)
  }

  async addListener<E extends NotificationsEvent>(
    event: E,
    listener: (data: NotificationsEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(checkEvent(event), listener as (data: unknown) => void)
  }

  /** Shows the pending notifications that are due; one that repeats stays pending for its next time. */
  deliver(): void {
    const now = this.now()
    this.shown.push(...this.pending.filter(entry => entry.at <= now))
    this.pending = this.pending
      .map(entry => (entry.at <= now ? DevNotifications.next(entry, now) : entry))
      .filter(entry => entry.at > now)
      .sort((a, b) => a.at - b.at)
  }

  /** The notification with the next time of its `repeat`; unchanged without one. */
  private static next(notification: ScheduledNotification, now: number): ScheduledNotification {
    const { repeat } = notification
    return repeat ? { ...notification, at: nextRepeat(repeat, now) } : notification
  }

  /** Simulates an `action` event with the data the platform would deliver. */
  emit<E extends NotificationsEvent>(event: E, data: NotificationsEvents[E]): void {
    this.events.emit(event, data)
  }

  /**
   * Simulates the user tapping notification `id` (`actionId` `tap`) or
   * choosing an action. As a shell does, it submits the open request of the
   * choice (the chosen button's `open`, else the notification's) to the
   * development holder the app takes requests from, then emits `action`.
   */
  choose(id: string, actionId = 'tap'): void {
    const notification = this.shown.filter(entry => entry.id === id).pop()
    const data = notification ? notification.data : {}
    const button = notification?.actions.filter(action => action.id === actionId).pop()
    const place = button?.open ?? notification?.open
    submitDevOpen({
      v: 1,
      source: 'notification',
      ...(place === undefined ? {} : { route: place.route, params: place.params ?? {} }),
      detail: { id, actionId, data },
    })
    this.events.emit('action', { id, actionId, data })
  }
}

export { BridgeNotifications }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Notifications` plugin: {@link BridgeNotifications} on watchOS and Wear OS, {@link DevNotifications} in development. */
export const Notifications = registerPlugin<NotificationsPlugin>('Notifications', {
  watchos: () => new BridgeNotifications(),
  wearos: () => new BridgeNotifications(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const notifications = new DevNotifications()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('Notifications', (event, data) => {
            if (event === 'action') notifications.emit('action', data as NotificationActionEvent)
          })
          return notifications
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: NOTIFICATIONS_FAILURES,
    capability: 'notifications',
    denials: {
      requestPermissions: {
        bridge: () => ({ display: 'denied' }),
        preview: fallback => {
          if (fallback instanceof DevNotifications) fallback.permission = 'denied'
          return { display: 'denied' }
        },
      },
    },
  })
}

export { NOTIFICATIONS_FAILURES }
