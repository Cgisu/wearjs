/** Command ids. The manifest contributes the same list; a test fails when they differ. */
export const COMMAND_IDS = [
  'wear.sync',
  'wear.run',
  'wear.runSimulator',
  'wear.runWatch',
  'wear.build',
  'wear.buildRelease',
  'wear.doctor',
  'wear.addPlatform',
  'wear.refreshDevices',
  'wear.selectTarget',
  'wear.openPreview',
  'wear.openPreviewOnTarget',
  'wear.openSessionFile',
  'wear.stopPreview',
  'wear.previewScreen',
  'wear.startRecording',
  'wear.stopRecording',
  'wear.listRecordings',
  'wear.replayRecording',
  'wear.replayWithDebugger',
  'wear.writeScenario',
  'wear.applyFix',
  'wear.createApp',
  'wear.installCli',
  'wear.toggleCapability',
] as const

export type CommandId = (typeof COMMAND_IDS)[number]

export const SETTING_SECTION = 'wearjs'
export const SETTING_CLI_COMMAND = 'cliCommand'
/** `wearjs.codeLens.enabled`: the Preview lens above each screen. */
export const SETTING_CODE_LENS = 'codeLens.enabled'
/** `wearjs.watchLogs.reveal`: when the "wear.js: Watch" output shows itself. */
export const SETTING_WATCH_LOGS_REVEAL = 'watchLogs.reveal'
/** The output channel of the watch logs. */
export const WATCH_CHANNEL_NAME = 'wear.js: Watch'
export const TARGET_STATE_KEY = 'wear.target'
/** Set once the extension is active: the views are shown from then on. */
export const ACTIVE_CONTEXT = 'wear.active'
/** Per project directory, the hash of the wear.config.json the last successful sync saw. */
export const SYNCED_CONFIG_STATE_KEY = 'wear.syncedConfig'
