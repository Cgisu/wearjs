import type { WearPluginDescriptor } from '../descriptor'

export const SECURE_STORAGE = {
  descriptor: 1,
  name: 'SecureStorage',
  capabilities: [
    {
      key: 'secureStorage',
      description:
        'String values kept by the platform keystore through @wearjs/plugin-secure-storage: Keychain Services on watchOS and an Android Keystore key on Wear OS. On Wear OS it also excludes the encrypted values from cloud backup and device transfer.',
    },
  ],
  js: { api: 'SecureStorage', dev: 'DevSecureStorage' },
  watchos: {
    plugin: 'WearSecureStoragePlugin',
    sources: [{ from: 'native/watchos/WearSecureStoragePlugin.swift' }],
  },
  wearos: {
    plugin: 'wearjs.shell.WearSecureStoragePlugin',
    sources: [
      { from: 'native/wearos/WearSecureStoragePlugin.kt' },
      { from: 'native/wearos/SecureEnvelope.kt' },
      { from: 'native/wearos/KeystoreCipher.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/SecureEnvelopeTest.kt' }],
    // Backup rules that exclude only the secure-storage preferences file, so
    // every other file keeps the default backup behaviour (an <include> would
    // switch the default off). The values are sealed with a keystore key that
    // is not backed up, so a restored copy could never be read:
    // developer.android.com/identity/data/autobackup. The second file is the
    // Android 12 form (android:dataExtractionRules), for cloud backup and
    // device transfer alike.
    resources: [
      { from: 'native/wearos/res/xml/wear_backup_rules.xml', to: 'xml/wear_backup_rules.xml' },
      {
        from: 'native/wearos/res/xml/wear_data_extraction_rules.xml',
        to: 'xml/wear_data_extraction_rules.xml',
      },
    ],
    // The manifest points the backup rules at the two resources above.
    hostFeatures: ['backupExclusion'],
  },
} as const satisfies WearPluginDescriptor
