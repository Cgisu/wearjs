import {
  BridgeGlobals,
  resetBridge,
  resetPlatform,
  setErrorReporter,
  setPlatform,
} from '@wearjs/core'
import {
  BridgeNotifications,
  DevNotifications,
  MAX_DATA_BYTES,
  MAX_PENDING,
  Notifications,
  PENDING_LIMIT_MESSAGE,
  normalizeNotification,
  type NotificationActionEvent,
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

  it('rejects past the pending limit and on an id repeated in one call', async () => {
    const dev = new DevNotifications(() => 0)
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ id: `n${from + i}`, title: 't', at: 10 }))
    await dev.schedule({ notifications: many(0, MAX_PENDING) })
    await expect(dev.schedule({ notifications: many(MAX_PENDING, 1) })).rejects.toThrow(
      PENDING_LIMIT_MESSAGE,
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
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: raw => {
        const request = JSON.parse(raw)
        methods.push(request.method)
        const answer = answers.shift()!
        setTimeout(() => {
          const respond = (globalThis as BridgeGlobals).__wearNativeResponse
          if (answer.error) respond?.(request.callbackId, undefined, answer.error)
          else respond?.(request.callbackId, JSON.stringify(answer.result))
        })
      },
    }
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
})

describe('BridgeNotifications', () => {
  const fakeShell = (held: NotificationActionEvent[], results: Record<string, unknown> = {}) => {
    const calls: { plugin: string; method: string; args: unknown }[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: raw => {
        const request = JSON.parse(raw)
        calls.push({ plugin: request.plugin, method: request.method, args: request.args })
        let result: unknown = results[request.method]
        if (request.method === 'takeActions') result = { actions: held.splice(0) }
        setTimeout(() =>
          (globalThis as BridgeGlobals).__wearNativeResponse?.(
            request.callbackId,
            result === undefined ? undefined : JSON.stringify(result),
          ),
        )
      },
    }
    setPlatform('wearos')
    return calls
  }

  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')
    const call = Notifications.getPending()
    await flush() // the registry resolves lazily
    const request = JSON.parse(messages[0])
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
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: raw => {
        const request = JSON.parse(raw)
        setTimeout(() =>
          (globalThis as BridgeGlobals).__wearNativeResponse?.(
            request.callbackId,
            undefined,
            'actions unreadable',
          ),
        )
      },
    }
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
