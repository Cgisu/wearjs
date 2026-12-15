import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  BridgeGlobals,
  listenDevOpen,
  resetBridge,
  resetDevOpen,
  resetPlatform,
  setErrorReporter,
  setPlatform,
  takeDevOpen,
} from '@wearjs/core'
import { fakeHost, type HostRequest } from '../../../../test-support/fake-host'
import {
  BridgeNotifications,
  DevNotifications,
  MAX_DATA_BYTES,
  MAX_PENDING,
  MAX_PUSH_CATEGORIES,
  Notifications,
  NOTIFICATIONS_FAILURES,
  normalizeNotification,
  normalizePushOptions,
  nextRepeat,
  type NotificationActionEvent,
  type NotificationWeekday,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('normalizeNotification', () => {
  it('fills in the defaults', () => {
    expect(normalizeNotification({ id: 'a', title: 'Hi' })).toEqual({
      id: 'a',
      title: 'Hi',
      body: '',
      at: 0,
      priority: 'default',
      actions: [],
      data: {},
    })
    expect(
      normalizeNotification({
        id: 'run.1',
        title: 'Run',
        body: 'Time to go',
        at: 1796157000000.7,
        priority: 'high',
        actions: [{ id: 'start', title: 'Start' }],
        data: { km: 5 },
      }),
    ).toEqual({
      id: 'run.1',
      title: 'Run',
      body: 'Time to go',
      at: 1796157000000,
      priority: 'high',
      actions: [{ id: 'start', title: 'Start' }],
      data: { km: 5 },
    })
  })

  it.each([
    [null, 'each notification must be an object'],
    [{ id: 'a b', title: 'x' }, `the id "a b" must be 1 to 64 letters, digits, '.', '_' or '-'`],
    [{ id: 'x'.repeat(65), title: 'x' }, 'must be 1 to 64 letters'],
    [{ id: 'a', title: '' }, 'notification a needs a title'],
    [{ id: 'a', title: 't', body: 3 }, 'the body of notification a must be a string'],
    [{ id: 'a', title: 't', at: NaN }, 'the time of notification a must be epoch milliseconds'],
    [{ id: 'a', title: 't', priority: 'urgent' }, 'must be low, default or high'],
    [{ id: 'a', title: 't', actions: {} }, 'the actions of notification a must be a list'],
    [
      { id: 'a', title: 't', actions: [1, 2, 3, 4].map(n => ({ id: `b${n}`, title: 'B' })) },
      'notification a has 4 actions; the limit is 3',
    ],
    [{ id: 'a', title: 't', actions: [{ id: 'tap', title: 'T' }] }, "and not 'tap'"],
    [
      { id: 'a', title: 't', actions: [{ id: 'b', title: '' }] },
      'action b of notification a needs a title',
    ],
    [
      {
        id: 'a',
        title: 't',
        actions: [
          { id: 'b', title: 'B' },
          { id: 'b', title: 'C' },
        ],
      },
      'notification a has the action b twice',
    ],
    [{ id: 'a', title: 't', data: [] }, 'the data of notification a must be a JSON object'],
  ])('rejects %j', (value, message) => {
    expect(() => normalizeNotification(value)).toThrow(message)
  })

  it('counts data in UTF-8 bytes', () => {
    const fits = { t: 'x'.repeat(MAX_DATA_BYTES - '{"t":""}'.length) }
    expect(normalizeNotification({ id: 'a', title: 't', data: fits }).data).toBe(fits)
    const over = { t: 'é'.repeat(MAX_DATA_BYTES / 2) }
    expect(() => normalizeNotification({ id: 'a', title: 't', data: over })).toThrow(
      `the data of notification a is ${MAX_DATA_BYTES + 8} bytes as JSON; the limit is ${MAX_DATA_BYTES}`,
    )
  })

  it('keeps the screen to open of the notification and of each button', () => {
    const shaped = normalizeNotification({
      id: 'a',
      title: 't',
      open: { route: 'run', params: { id: 'r7' } },
      actions: [
        { id: 'pause', title: 'Pause', open: { route: 'pause' } },
        { id: 'skip', title: 'Skip' },
      ],
    })
    expect(shaped.open).toEqual({ route: 'run', params: { id: 'r7' } })
    expect(shaped.actions).toEqual([
      { id: 'pause', title: 'Pause', open: { route: 'pause' } },
      { id: 'skip', title: 'Skip' },
    ])
    // Without one, the shape has no open field.
    expect('open' in normalizeNotification({ id: 'b', title: 't' })).toBe(false)
  })

  it.each([
    [{ open: 'run' }, 'the open of notification a needs a route of 1 to 64 characters'],
    [{ open: { route: '' } }, 'the open of notification a needs a route of 1 to 64 characters'],
    [
      { open: { route: 'r'.repeat(65) } },
      'the open of notification a needs a route of 1 to 64 characters',
    ],
    [
      { open: { route: 'run', params: [1] } },
      'the params of the open of notification a must be a JSON object',
    ],
    [
      { open: { route: 'run', params: { t: 'x'.repeat(MAX_DATA_BYTES) } } },
      `the params of the open of notification a are ${MAX_DATA_BYTES + 8} bytes as JSON; the limit is ${MAX_DATA_BYTES}`,
    ],
    [
      { actions: [{ id: 'go', title: 'Go', open: { params: {} } }] },
      'the open of action go of notification a needs a route of 1 to 64 characters',
    ],
  ])('rejects the open %j', (fields, message) => {
    expect(() => normalizeNotification({ id: 'a', title: 't', ...fields })).toThrow(message)
  })
})

describe('a repeat', () => {
  const repeatOf = (repeat: unknown) =>
    normalizeNotification({ id: 'a', title: 'A', repeat }).repeat

  it('is a time of the day with every weekday once, in the order of the week', () => {
    expect(repeatOf({ hour: 8 })).toEqual({ hour: 8, minute: 0, weekdays: [] })
    expect(repeatOf({ hour: 18, minute: 30, weekdays: ['thu', 'mon', 'thu'] })).toEqual({
      hour: 18,
      minute: 30,
      weekdays: ['mon', 'thu'],
    })
    // All seven are every day, which is one request on watchOS instead of seven.
    const all = ['sat', 'fri', 'thu', 'wed', 'tue', 'mon', 'sun']
    expect(repeatOf({ hour: 0, weekdays: all })).toEqual({ hour: 0, minute: 0, weekdays: [] })
  })

  it('refuses what is not one', () => {
    const refused: [unknown, string][] = [
      ['08:00', 'the repeat of notification a must be an object'],
      [{}, 'the repeat of notification a needs an hour from 0 to 23'],
      [{ hour: 24 }, 'the repeat of notification a needs an hour from 0 to 23'],
      [{ hour: 7.5 }, 'the repeat of notification a needs an hour from 0 to 23'],
      [{ hour: 8, minute: 60 }, 'the minute in the repeat of notification a must be from 0 to 59'],
      [
        { hour: 8, weekdays: [] },
        'the weekdays in the repeat of notification a must be a non-empty list of sun, mon, tue, wed, thu, fri, sat',
      ],
      [
        { hour: 8, weekdays: ['monday'] },
        'the weekdays in the repeat of notification a must be a non-empty list of sun, mon, tue, wed, thu, fri, sat',
      ],
    ]
    for (const [repeat, detail] of refused) {
      expect(() => repeatOf(repeat)).toThrow(`Notifications.schedule failed: ${detail}`)
    }
    expect(() =>
      normalizeNotification({ id: 'a', title: 'A', at: 5, repeat: { hour: 8 } }),
    ).toThrow('Notifications.schedule failed: notification a has both at and repeat')
  })

  /** The cases the Wear OS shell is tested with. */
  const table = fs
    .readFileSync(
      path.resolve(__dirname, '../native/wearos/tests/WearNotificationsStoreTest.kt'),
      'utf8',
    )
    .split('private val repeatCases = """')[1]!
    .split('"""')[0]!
    .trim()
    .split('\n')
    .map(line => line.split('|').map(cell => cell.trim()))

  it('is due at the time the Wear OS shell computes, in each time zone', () => {
    const zone = process.env.TZ
    try {
      expect(table).toHaveLength(12)
      for (const [name, after, time, days, next] of table as [
        string,
        string,
        string,
        string,
        string,
      ][]) {
        process.env.TZ = name
        expect(
          Intl.DateTimeFormat().resolvedOptions().timeZone.replace('Calcutta', 'Kolkata'),
        ).toBe(name)
        const [hour, minute] = time.split(':').map(Number) as [number, number]
        const weekdays = days === '*' ? [] : (days.split(',') as NotificationWeekday[])
        const due = nextRepeat({ hour, minute, weekdays }, Date.parse(after))
        expect([name, after, time, days, new Date(due).toISOString().replace('.000', '')]).toEqual([
          name,
          after,
          time,
          days,
          next,
        ])
      }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
})

describe('DevNotifications', () => {
  it('asks for permission once', async () => {
    const dev = new DevNotifications()
    await expect(dev.checkPermissions()).resolves.toEqual({ display: 'prompt' })
    await expect(dev.requestPermissions()).resolves.toEqual({ display: 'granted' })
    dev.permission = 'denied'
    await expect(dev.requestPermissions()).resolves.toEqual({ display: 'denied' })
  })

  it('shows immediate notifications, keeps later ones pending, and delivers them when due', async () => {
    let now = 1000
    const dev = new DevNotifications(() => now)
    await expect(
      dev.schedule({
        notifications: [
          { id: 'later', title: 'Later', at: 5000 },
          { id: 'now', title: 'Now' },
          { id: 'soon', title: 'Soon', at: 3000 },
        ],
      }),
    ).resolves.toEqual({ ids: ['later', 'now', 'soon'] })
    expect(dev.shown.map(entry => entry.id)).toEqual(['now'])
    const { notifications } = await dev.getPending()
    expect(notifications.map(entry => entry.id)).toEqual(['soon', 'later'])

    // The same id replaces; cancel removes.
    await dev.schedule({ notifications: [{ id: 'soon', title: 'Moved', at: 6000 }] })
    await dev.cancel({ ids: ['later', 'unknown'] })
    expect((await dev.getPending()).notifications).toEqual([
      expect.objectContaining({ id: 'soon', title: 'Moved', at: 6000 }),
    ])

    now = 6000
    dev.deliver()
    expect(dev.shown.map(entry => entry.id)).toEqual(['now', 'soon'])
    expect((await dev.getPending()).notifications).toEqual([])
  })

  it('keeps a repeat pending with its next time until it is cancelled', async () => {
    const day = (date: number, hour: number) => new Date(2026, 11, date, hour).getTime()
    let now = day(15, 7)
    const dev = new DevNotifications(() => now)
    await dev.schedule({
      notifications: [
        { id: 'daily', title: 'Daily', repeat: { hour: 8 } },
        { id: 'once', title: 'Once', at: day(15, 9) },
      ],
    })
    const pending = async () =>
      (await dev.getPending()).notifications.map(entry => [entry.id, entry.at])
    expect(dev.shown).toEqual([])
    expect(await pending()).toEqual([
      ['daily', day(15, 8)],
      ['once', day(15, 9)],
    ])

    now = day(15, 10)
    dev.deliver()
    expect(dev.shown.map(entry => entry.id)).toEqual(['daily', 'once'])
    expect(await pending()).toEqual([['daily', day(16, 8)]])

    // Scheduled again without a repeat, it ends.
    await dev.schedule({ notifications: [{ id: 'daily', title: 'Once more', at: day(15, 11) }] })
    now = day(15, 12)
    dev.deliver()
    expect(await pending()).toEqual([])
  })

  it('counts a repeat once for each of its weekdays', async () => {
    const dev = new DevNotifications(() => 0)
    const limit = NOTIFICATIONS_FAILURES.error('pendingLimit').message
    const others = Array.from({ length: MAX_PENDING - 3 }, (_, i) => ({
      id: `n${i}`,
      title: 't',
      at: 10,
    }))
    await dev.schedule({ notifications: others })
    const on = (id: string, weekdays: NotificationWeekday[]) =>
      dev.schedule({ notifications: [{ id, title: 't', repeat: { hour: 8, weekdays } }] })
    await expect(on('four', ['mon', 'tue', 'wed', 'thu'])).rejects.toThrow(limit)
    await expect(on('three', ['mon', 'tue', 'wed'])).resolves.toEqual({ ids: ['three'] })
    await expect(on('one', ['mon'])).rejects.toThrow(limit)
    // In one call too, before anything reaches a shell.
    const weekly = Array.from({ length: 11 }, (_, i) => ({
      id: `w${i}`,
      title: 't',
      repeat: {
        hour: 8,
        weekdays: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as NotificationWeekday[],
      },
    }))
    await expect(new DevNotifications().schedule({ notifications: weekly })).rejects.toThrow(limit)
  })

  it('rejects past the pending limit and on an id repeated in one call', async () => {
    const dev = new DevNotifications(() => 0)
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ id: `n${from + i}`, title: 't', at: 10 }))
    await dev.schedule({ notifications: many(0, MAX_PENDING) })
    await expect(dev.schedule({ notifications: many(MAX_PENDING, 1) })).rejects.toThrow(
      NOTIFICATIONS_FAILURES.error('pendingLimit').message,
    )
    // Replacing one that is pending stays within the limit.
    await expect(dev.schedule({ notifications: many(0, 1) })).resolves.toEqual({ ids: ['n0'] })
    await expect(
      dev.schedule({
        notifications: [
          { id: 'x', title: 't' },
          { id: 'x', title: 'u' },
        ],
      }),
    ).rejects.toThrow('Notifications.schedule failed: the id x appears twice')
    await expect(dev.schedule({ notifications: [] })).rejects.toThrow(
      'Notifications.schedule failed: it needs a non-empty list of notifications',
    )
    await expect(dev.cancel({ ids: 'x' as never })).rejects.toThrow(
      'Notifications.cancel needs a list of ids',
    )
  })

  it('reports the chosen action with the notification data', async () => {
    const dev = new DevNotifications(() => 0)
    const received: NotificationActionEvent[] = []
    await dev.addListener('action', event => received.push(event))
    await dev.schedule({ notifications: [{ id: 'a', title: 't', data: { k: 1 } }] })
    dev.choose('a')
    dev.choose('a', 'snooze')
    expect(received).toEqual([
      { id: 'a', actionId: 'tap', data: { k: 1 } },
      { id: 'a', actionId: 'snooze', data: { k: 1 } },
    ])
  })
})

describe('DevNotifications.choose and the open request', () => {
  const g = globalThis as { __WEAR_OPEN__?: unknown }
  afterEach(() => {
    resetDevOpen()
    delete g.__WEAR_OPEN__
  })

  const shown = async () => {
    const dev = new DevNotifications(() => 1000)
    await dev.schedule({
      notifications: [
        {
          id: 'run',
          title: 'Run',
          data: { n: 1 },
          open: { route: 'summary', params: { run: '42' } },
          actions: [
            { id: 'share', title: 'Share', open: { route: 'share' } },
            { id: 'later', title: 'Later' },
          ],
        },
        { id: 'plain', title: 'Plain' },
      ],
    })
    return dev
  }

  it('submits the request a shell would, before the app runs, and still emits action', async () => {
    const dev = await shown()
    const actions: unknown[] = []
    await dev.addListener('action', event => void actions.push(event))
    dev.choose('run')
    expect(JSON.parse(String(g.__WEAR_OPEN__))).toEqual({
      v: 1,
      source: 'notification',
      route: 'summary',
      params: { run: '42' },
      detail: { id: 'run', actionId: 'tap', data: { n: 1 } },
    })
    expect(actions).toEqual([{ id: 'run', actionId: 'tap', data: { n: 1 } }])
  })

  it('uses the place of the chosen button, else of the notification, and none without one', async () => {
    const dev = await shown()
    const held: unknown[] = []
    const stop = listenDevOpen(() => held.push(JSON.parse(String(takeDevOpen()))))
    dev.choose('run', 'share')
    dev.choose('run', 'later')
    dev.choose('plain')
    stop()
    expect(held).toEqual([
      expect.objectContaining({
        route: 'share',
        params: {},
        detail: expect.objectContaining({ actionId: 'share' }),
      }),
      expect.objectContaining({ route: 'summary', params: { run: '42' } }),
      { v: 1, source: 'notification', detail: { id: 'plain', actionId: 'tap', data: {} } },
    ])
  })
})

describe('registerForPush', () => {
  it('resolves the dev registration, and a settable one', async () => {
    const dev = new DevNotifications()
    await expect(dev.registerForPush()).resolves.toEqual({
      token: 'dev-push-token',
      platform: 'apns',
      environment: 'development',
    })
    dev.pushRegistration = { token: 'abc', platform: 'fcm', environment: 'production' }
    await expect(dev.registerForPush()).resolves.toEqual({
      token: 'abc',
      platform: 'fcm',
      environment: 'production',
    })
  })

  it('calls the shell and passes its answer and its rejection through', async () => {
    const answers: { result?: unknown; error?: string }[] = [
      { result: { token: 'ab12', platform: 'apns', environment: 'development' } },
      { error: 'Notifications.registerForPush is not available on Wear OS yet' },
    ]
    const methods: string[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request => {
      methods.push(request.method)
      const answer = answers.shift()!
      setTimeout(() => {
        const respond = (globalThis as BridgeGlobals).__wearNativeResponse
        if (answer.error) respond?.(request.callbackId, undefined, 'UNAVAILABLE', answer.error)
        else respond?.(request.callbackId, JSON.stringify(answer.result))
      })
    })
    setPlatform('wearos')
    const bridge = new BridgeNotifications()
    await expect(bridge.registerForPush()).resolves.toEqual({
      token: 'ab12',
      platform: 'apns',
      environment: 'development',
    })
    await expect(bridge.registerForPush()).rejects.toThrow(
      'Notifications.registerForPush is not available on Wear OS yet',
    )
    expect(methods).toEqual(['registerForPush', 'registerForPush'])
  })

  it('sends the checked categories, and none when the call names none', async () => {
    const args: unknown[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = fakeHost(request => {
      args.push(request.args)
      setTimeout(() =>
        (globalThis as BridgeGlobals).__wearNativeResponse?.(
          request.callbackId,
          JSON.stringify({ token: 'ab12', platform: 'apns', environment: 'development' }),
        ),
      )
    })
    setPlatform('watchos')
    const bridge = new BridgeNotifications()
    await bridge.registerForPush({
      categories: {
        run: [
          { id: 'share', title: 'Share', open: { route: 'share', params: { n: 1 } } },
          { id: 'later', title: 'Later' },
        ],
      },
    })
    await bridge.registerForPush()
    await bridge.registerForPush({ categories: {} })
    expect(args).toEqual([
      {
        categories: [
          {
            name: 'run',
            actions: [
              { id: 'share', title: 'Share', open: { route: 'share', params: { n: 1 } } },
              { id: 'later', title: 'Later' },
            ],
          },
        ],
      },
      {},
      { categories: [] },
    ])
  })

  it('rejects categories the shells could not show, before the shell is called', async () => {
    const methods: string[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request =>
      methods.push(request.method),
    )
    setPlatform('wearos')
    const bridge = new BridgeNotifications()
    await expect(bridge.registerForPush({ categories: { 'wearjs.x': [] } })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
    expect(methods).toEqual([])
  })

  it.each([
    [null, 'the options must be an object'],
    [{ categories: [] }, 'the categories must be an object of category names and their actions'],
    [
      { categories: { 'a b': [{ id: 'x', title: 'X' }] } },
      `the category name "a b" must be 1 to 64 letters, digits, '.', '_' or '-', and not start with wearjs.`,
    ],
    [
      { categories: { 'wearjs.run': [{ id: 'x', title: 'X' }] } },
      `the category name "wearjs.run" must be 1 to 64 letters, digits, '.', '_' or '-', and not start with wearjs.`,
    ],
    [{ categories: { run: [] } }, 'category run needs at least one action'],
    [{ categories: { run: 'share' } }, 'the actions of category run must be a list'],
    [
      { categories: { run: [{ id: 'tap', title: 'Tap' }] } },
      `an action id of category run must be 1 to 64 letters, digits, '.', '_' or '-', and not 'tap'`,
    ],
    [{ categories: { run: [{ id: 'a', title: '' }] } }, 'action a of category run needs a title'],
    [
      {
        categories: {
          run: [
            { id: 'a', title: 'A' },
            { id: 'a', title: 'B' },
          ],
        },
      },
      'category run has the action a twice',
    ],
    [
      {
        categories: {
          run: ['a', 'b', 'c', 'd'].map(id => ({ id, title: id })),
        },
      },
      'category run has 4 actions; the limit is 3',
    ],
    [
      { categories: { run: [{ id: 'a', title: 'A', open: { route: '' } }] } },
      'the open of action a of category run needs a route of 1 to 64 characters',
    ],
  ])('rejects %j', (options, message) => {
    expect(() => normalizePushOptions(options)).toThrow(
      `Notifications.registerForPush failed: ${message}`,
    )
  })

  it(`takes ${MAX_PUSH_CATEGORIES} categories and rejects one more`, () => {
    const categories: Record<string, { id: string; title: string }[]> = {}
    for (let i = 0; i < MAX_PUSH_CATEGORIES; i++) categories[`c${i}`] = [{ id: 'a', title: 'A' }]
    expect(normalizePushOptions({ categories }).categories).toHaveLength(MAX_PUSH_CATEGORIES)
    categories.extra = [{ id: 'a', title: 'A' }]
    expect(() => normalizePushOptions({ categories })).toThrow(
      `there are ${MAX_PUSH_CATEGORIES + 1} categories; the limit is ${MAX_PUSH_CATEGORIES}`,
    )
  })

  it('shows a dev push with the buttons of its category, and a choice opens the button screen', async () => {
    const dev = new DevNotifications()
    await dev.registerForPush({
      categories: { run: [{ id: 'share', title: 'Share', open: { route: 'share' } }] },
    })
    dev.receivePush({ id: 'p1', title: 'Run done', category: 'run', data: { km: 5 } })
    dev.receivePush({ id: 'p2', title: 'Other', category: 'unknown' })
    expect(dev.shown.map(entry => [entry.id, entry.actions.map(action => action.id)])).toEqual([
      ['p1', ['share']],
      ['p2', []],
    ])
    const heard: NotificationActionEvent[] = []
    await dev.addListener('action', event => heard.push(event))
    const held: unknown[] = []
    const stop = listenDevOpen(() => held.push(JSON.parse(String(takeDevOpen()))))
    dev.choose('p1', 'share')
    stop()
    resetDevOpen()
    expect(held).toEqual([
      expect.objectContaining({
        route: 'share',
        detail: expect.objectContaining({ actionId: 'share' }),
      }),
    ])
    expect(heard).toEqual([{ id: 'p1', actionId: 'share', data: { km: 5 } }])
    // A later call without categories keeps them; one with categories replaces them.
    await dev.registerForPush()
    expect(Object.keys(dev.pushCategories)).toEqual(['run'])
    await dev.registerForPush({ categories: { done: [{ id: 'ok', title: 'OK' }] } })
    expect(Object.keys(dev.pushCategories)).toEqual(['done'])
  })
})

describe('BridgeNotifications', () => {
  const fakeShell = (held: NotificationActionEvent[], results: Record<string, unknown> = {}) => {
    const calls: { plugin: string; method: string; args: unknown }[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request => {
      calls.push({ plugin: request.plugin, method: request.method, args: request.args })
      let result: unknown = results[request.method]
      if (request.method === 'takeActions') result = { actions: held.splice(0) }
      setTimeout(() =>
        (globalThis as BridgeGlobals).__wearNativeResponse?.(
          request.callbackId,
          result === undefined ? undefined : JSON.stringify(result),
        ),
      )
    })
    setPlatform('wearos')
    return calls
  }

  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const messages: HostRequest[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = fakeHost(request => messages.push(request))
    setPlatform('watchos')
    const call = Notifications.getPending()
    await flush() // the registry resolves lazily
    const request = messages[0]
    expect(request).toMatchObject({ plugin: 'Notifications', method: 'getPending' })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ notifications: [] }),
    )
    await expect(call).resolves.toEqual({ notifications: [] })
  })

  it('sends the complete shape to the shell after checking it', async () => {
    const calls = fakeShell([], { schedule: { ids: ['a'] } })
    const plugin = new BridgeNotifications()
    await expect(
      plugin.schedule({ notifications: [{ id: 'a', title: 'Hi', at: 5 }] }),
    ).resolves.toEqual({
      ids: ['a'],
    })
    expect(calls).toEqual([
      {
        plugin: 'Notifications',
        method: 'schedule',
        args: {
          notifications: [
            { id: 'a', title: 'Hi', body: '', at: 5, priority: 'default', actions: [], data: {} },
          ],
        },
      },
    ])
    await expect(plugin.schedule({ notifications: [{ id: '', title: 'x' }] })).rejects.toThrow(
      'Notifications.schedule failed',
    )
    expect(calls).toHaveLength(1)
    await plugin.cancel({ ids: ['a'] })
    expect(calls[1]).toEqual({ plugin: 'Notifications', method: 'cancel', args: { ids: ['a'] } })
  })

  it('hands held actions to the first listener, and pulls again on the shell signal', async () => {
    const held: NotificationActionEvent[] = [{ id: 'a', actionId: 'tap', data: { k: 1 } }]
    const calls = fakeShell(held)
    const plugin = new BridgeNotifications()
    const received: NotificationActionEvent[] = []
    const handle = await plugin.addListener('action', event => received.push(event))
    for (let i = 0; i < 5; i++) await flush()
    expect(received).toEqual([{ id: 'a', actionId: 'tap', data: { k: 1 } }])

    held.push({ id: 'b', actionId: 'snooze', data: {} })
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Notifications', 'actions', '{}')
    for (let i = 0; i < 5; i++) await flush()
    expect(received.map(event => event.actionId)).toEqual(['tap', 'snooze'])

    // Without a listener the shell keeps them.
    expect(handle.remove()).toBeUndefined()
    held.push({ id: 'c', actionId: 'tap', data: {} })
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Notifications', 'actions', '{}')
    for (let i = 0; i < 5; i++) await flush()
    expect(held).toHaveLength(1)
    expect(calls.filter(call => call.method === 'takeActions')).toHaveLength(2)
  })

  it('reports a pull of held actions that fails', async () => {
    const reported: [string, string][] = []
    setErrorReporter((error, context) => reported.push([(error as Error).message, context]))
    ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request => {
      setTimeout(() =>
        (globalThis as BridgeGlobals).__wearNativeResponse?.(
          request.callbackId,
          undefined,
          'NATIVE_ERROR',
          'actions unreadable',
        ),
      )
    })
    setPlatform('wearos')
    try {
      await new BridgeNotifications().addListener('action', () => undefined)
      for (let i = 0; i < 3; i++) await flush()
      ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Notifications', 'actions', '{}')
      for (let i = 0; i < 3; i++) await flush()
      expect(reported).toEqual([
        ['actions unreadable', 'Notifications actions'],
        ['actions unreadable', 'Notifications actions'],
      ])
    } finally {
      setErrorReporter()
    }
  })

  it('rejects an unknown event', async () => {
    fakeShell([])
    await expect(
      new BridgeNotifications().addListener('tap' as never, () => undefined),
    ).rejects.toThrow('Notifications has no event tap')
  })
})
