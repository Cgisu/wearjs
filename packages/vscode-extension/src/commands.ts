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
  'wear.stopPreview',
  'wear.createApp',
  'wear.installCli',
  'wear.toggleCapability',
] as const

export type CommandId = (typeof COMMAND_IDS)[number]

export const SETTING_SECTION = 'wearjs'
export const SETTING_CLI_COMMAND = 'cliCommand'
export const TARGET_STATE_KEY = 'wear.target'
/** Set once the extension is active: the views are shown from then on. */
export const ACTIVE_CONTEXT = 'wear.active'
/** Per project directory, the hash of the wear.config.json the last successful sync saw. */
export const SYNCED_CONFIG_STATE_KEY = 'wear.syncedConfig'
