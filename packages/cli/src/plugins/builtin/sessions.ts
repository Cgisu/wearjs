import type { WearPluginDescriptor } from '../descriptor'

/** Ongoing activity library of the Sessions plugin. */
export const WEAR_ONGOING_VERSION = '1.1.0'

export const SESSIONS = {
  descriptor: 1,
  name: 'Sessions',
  capabilities: [
    {
      key: 'sessions',
      description:
        'A long-running task of the user (a timer, a breathing exercise) kept alive with the wrist down through @wearjs/plugin-sessions: an extended runtime session of `watchos.sessionType` on watchOS, a foreground service with an ongoing activity on Wear OS.',
    },
  ],
  config: [
    {
      path: 'watchos.sessionType',
      type: 'string',
      enum: ['self-care', 'mindfulness', 'physical-therapy'],
      description:
        'The extended runtime session type of `capabilities.sessions`, chosen by what the app is for (App Review checks it): `self-care` (in front, up to 10 minutes), `mindfulness` (in front, up to 1 hour) or `physical-therapy` (also in the background, up to 1 hour). Required to generate the watchOS project with sessions on.',
      example: 'mindfulness',
      requiredWhen: { capability: 'sessions' },
      requiredMessage:
        'capabilities.sessions needs watchos.sessionType for watchOS: one of self-care, mindfulness, physical-therapy, chosen by what the app is for',
    },
    {
      path: 'wearos.sessionDescription',
      type: 'string',
      description:
        'What the foreground service of `capabilities.sessions` does, in a sentence; written as the special-use subtype that Google Play reviews. Required to generate the Wear OS project with sessions on.',
      pattern: '\\S',
      example:
        'Keeps a breathing exercise the user started running and visible with the wrist down.',
      requiredWhen: { capability: 'sessions' },
      requiredMessage:
        'capabilities.sessions needs wearos.sessionDescription: a sentence that says what the session is for. ' +
        'Google Play reviews this text (the special-use foreground service declaration), so set ' +
        '"wearos": { "sessionDescription": "<text>" } in wear.config.json.',
    },
  ],
  js: { api: 'Sessions', dev: 'DevSessions' },
  watchos: {
    plugin: 'WearSessionsPlugin',
    sources: [
      { from: 'native/watchos/WearSessionsPlugin.swift' },
      { from: 'native/watchos/WearSessions.swift' },
    ],
    backgroundModes: [{ mode: { config: 'watchos.sessionType' } }],
  },
  wearos: {
    plugin: 'wearjs.shell.WearSessionsPlugin',
    sources: [
      { from: 'native/wearos/WearSessionsPlugin.kt' },
      { from: 'native/wearos/WearSessionModel.kt' },
      { from: 'native/wearos/WearSessions.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearSessionModelTest.kt' }],
    resources: [
      { from: 'native/wearos/res/drawable/wearjs_session.xml', to: 'drawable/wearjs_session.xml' },
    ],
    permissions: [
      { name: 'android.permission.POST_NOTIFICATIONS' },
      { name: 'android.permission.FOREGROUND_SERVICE_SPECIAL_USE' },
      { name: 'android.permission.FOREGROUND_SERVICE' },
    ],
    components: [
      {
        kind: 'service',
        name: 'wearjs.shell.WearSessionService',
        exported: false,
        foregroundServiceType: 'specialUse',
        properties: [
          {
            name: 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            value: { config: 'wearos.sessionDescription' },
          },
        ],
        comment:
          'Keeps a session running with the wrist down. Google Play reviews the\nsubtype text (the special-use foreground service declaration).',
      },
      {
        kind: 'receiver',
        name: 'wearjs.shell.WearSessionAlarmReceiver',
        exported: false,
        comment: 'Ends a countdown at its time when the watch was asleep.',
      },
    ],
    dependencies: [
      {
        notation: `androidx.wear:wear-ongoing:${WEAR_ONGOING_VERSION}`,
        comment:
          'Sessions plugin: the ongoing activity of the session on the watch face and in Recents.',
      },
    ],
  },
} as const satisfies WearPluginDescriptor
