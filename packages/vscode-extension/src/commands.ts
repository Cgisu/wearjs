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
] as const

export type CommandId = (typeof COMMAND_IDS)[number]

export const SETTING_SECTION = 'wearjs'
export const SETTING_CLI_COMMAND = 'cliCommand'
export const TARGET_STATE_KEY = 'wear.target'
export const ACTIVE_CONTEXT = 'wear.active'
