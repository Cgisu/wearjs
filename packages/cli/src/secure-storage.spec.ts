import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import { CONFIG_FILE, loadConfig, validateConfig, writeConfig } from './config'
import { CONFIG_SPEC, configJsonSchema } from './config-spec'
import { getPlatformDefinition } from './platforms'
import { DEFAULT_CAPABILITIES, resolveCapabilities } from './platforms/capabilities'
import { installWorkspacePlugins, workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

const generate = (platform: 'watchos' | 'wearos', secureStorage?: boolean) =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: {
      ...base,
      ...(secureStorage === undefined ? {} : { capabilities: { secureStorage } }),
    },
  })

type Files = ReturnType<typeof generate>

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SWIFT = 'Sources/WearRuntime.swift'
const KOTLIN = 'wearjs/shell/WearRuntime.kt'
const SWIFT_PLUGIN = 'Sources/WearSecureStoragePlugin.swift'
const KOTLIN_PLUGIN = 'wearjs/shell/WearSecureStoragePlugin.kt'
const MANIFEST = 'AndroidManifest.xml'

const permissions = (manifest: string): string[] =>
  [...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map(m => m[1])

/**
 * The entry of the generated table of plugins the project could enable
 * (`WearGenerated.disabledPlugins` on watchOS, `WearGenerated.DISABLED_PLUGINS`
 * on Wear OS): the plugin and the setting its DISABLED message quotes.
 */
const disabledEntry = (platform: 'watchos' | 'wearos', plugin: string, key: string): string =>
  `${JSON.stringify(plugin)}${platform === 'watchos' ? ':' : ' to'} ${JSON.stringify(`"capabilities": { "${key}": true }`)},`

/** The runtime line that answers a call to a plugin of that table with DISABLED. */
const DISABLED_LOOKUP = {
  watchos: 'if let setting = WearGenerated.disabledPlugins[plugin] {',
  wearos: 'val setting = WearGenerated.DISABLED_PLUGINS[plugin]',
} as const

describe('secureStorage capability', () => {
  it('is off by default and in the configuration spec', () => {
    expect(DEFAULT_CAPABILITIES.secureStorage).toBe(false)
    expect(resolveCapabilities(base, workspacePlugins()).secureStorage).toBe(false)
    expect(
      resolveCapabilities({ ...base, capabilities: { secureStorage: true } }, workspacePlugins())
        .secureStorage,
    ).toBe(true)
    expect(CONFIG_SPEC.capabilities.fields.secureStorage.default).toBe(false)
    const schema = configJsonSchema() as any
    expect(schema.properties.capabilities.properties.secureStorage).toMatchObject({
      type: 'boolean',
      default: false,
    })
  })

  it('validates as a boolean', () => {
    expect(() => validateConfig({ ...base, capabilities: { secureStorage: true } })).not.toThrow()
    expect(() => validateConfig({ ...base, capabilities: { secureStorage: 'yes' } })).toThrow(
      'capabilities.secureStorage must be true or false',
    )
  })

  describe('off', () => {
    it.each([[undefined], [false]])('generates no handler for %p', flag => {
      const watchos = generate('watchos', flag)
      const wearos = generate('wearos', flag)
      const swift = text(watchos, SWIFT)
      const kotlin = text(wearos, KOTLIN)
      expect(find(watchos, SWIFT_PLUGIN)).toBeUndefined()
      expect(text(watchos, 'WearPlugins.swift')).not.toContain('SecureStorage')
      expect(swift).not.toContain('SecureStorage')
      expect(swift).not.toContain('kSecClassGenericPassword')
      expect(swift).not.toContain('import Security')
      expect(find(wearos, KOTLIN_PLUGIN)).toBeUndefined()
      expect(text(wearos, 'WearPlugins.kt')).not.toContain('SecureStorage')
      expect(kotlin).not.toContain('SecureStorage')
      expect(kotlin).not.toContain('KeystoreCipher')
    })

    it('fails a call with the setting to enable, in each shell', () => {
      expect(text(generate('watchos'), 'WearGenerated.swift')).toContain(
        disabledEntry('watchos', 'SecureStorage', 'secureStorage'),
      )
      expect(text(generate('wearos'), 'WearGenerated.kt')).toContain(
        disabledEntry('wearos', 'SecureStorage', 'secureStorage'),
      )
      const swift = text(generate('watchos'), SWIFT)
      expect(swift).toContain(DISABLED_LOOKUP.watchos)
      expect(swift).toContain(
        'result: .fail(.disabled, "\\(plugin) is disabled: set \\(setting) in wear.config.json and run wear sync"),',
      )
      const kotlin = text(generate('wearos'), KOTLIN)
      expect(kotlin).toContain(DISABLED_LOOKUP.wearos)
      expect(kotlin).toContain(
        'WearResult.fail(WearErrorCode.DISABLED, "$plugin is disabled: set $setting in wear.config.json and run wear sync")',
      )
    })

    it('generates no Android sources, tests, backup rules or manifest attributes', () => {
      const files = generate('wearos')
      for (const name of [
        'SecureEnvelope.kt',
        'KeystoreCipher.kt',
        'SecureEnvelopeTest.kt',
        'wear_backup_rules.xml',
        'wear_data_extraction_rules.xml',
      ]) {
        expect(find(files, name)).toBeUndefined()
      }
      const manifest = text(files, MANIFEST)
      expect(manifest).not.toContain('dataExtractionRules')
      expect(manifest).not.toContain('fullBackupContent')
    })
  })

  describe('on', () => {
    const swift = text(generate('watchos', true), SWIFT_PLUGIN)
    const kotlin = text(generate('wearos', true), KOTLIN_PLUGIN)

    it('registers the handler from its own file and no longer lists it as disabled', () => {
      expect(text(generate('watchos', true), 'WearPlugins.swift')).toContain(
        '  WearSecureStoragePlugin.register(runtime)\n',
      )
      expect(swift).toContain('runtime.registerPlugin("SecureStorage")')
      expect(text(generate('watchos', true), SWIFT)).not.toContain('SecureStorage')
      expect(text(generate('watchos', true), SWIFT)).not.toContain('import Security')
      expect(text(generate('watchos', true), 'WearGenerated.swift')).not.toContain(
        '"SecureStorage"',
      )
      expect(text(generate('wearos', true), 'WearPlugins.kt')).toContain(
        '  wearjs.shell.WearSecureStoragePlugin.register(runtime)\n',
      )
      expect(kotlin).toContain('runtime.registerPlugin("SecureStorage")')
      expect(text(generate('wearos', true), KOTLIN)).not.toContain('SecureStorage')
      expect(text(generate('wearos', true), 'WearGenerated.kt')).not.toContain('"SecureStorage"')
    })

    it('stores Keychain generic passwords, device-only and not synchronized, on watchOS', () => {
      expect(swift).toContain('import Security')
      expect(swift).toContain('kSecClass as String: kSecClassGenericPassword')
      expect(swift).toContain('kSecAttrService as String: service')
      expect(swift).toContain('".wear.secure-storage"')
      expect(swift).toContain('kSecAttrSynchronizable as String: false')
      expect(swift).toContain('kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly')
      expect(swift).not.toContain('kSecAttrAccessGroup')
      expect(swift).toContain('SecItemUpdate(')
      expect(swift).toContain('errSecItemNotFound')
      expect(swift).toContain('SecCopyErrorMessageString(status, nil)')
      expect(swift).toContain('Keychain status')
    })

    it('limits clear and keys to the plugin service', () => {
      // Both build their query from the service-bound helper.
      expect(swift).toContain('SecItemDelete(query(nil) as CFDictionary)')
      expect(swift).toContain('var lookup = query(nil)')
    })

    it('seals values with a keystore AES-GCM key on Wear OS', () => {
      const files = generate('wearos', true)
      const cipher = text(files, 'KeystoreCipher.kt')
      expect(cipher).toContain('"AndroidKeyStore"')
      expect(cipher).toContain('"AES/GCM/NoPadding"')
      expect(cipher).toContain('PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT')
      expect(cipher).toContain('.setKeySize(256)')
      expect(cipher).toContain('setRandomizedEncryptionRequired(true)')
      expect(cipher).toContain('KEY_ALIAS = "wearjs.secure-storage.v1"')
      expect(cipher).toContain('cipher.updateAAD(associatedData)')
      expect(cipher).not.toContain('setUserAuthenticationRequired')
      expect(kotlin).toContain('getSharedPreferences("wear_secure_storage"')
      expect(kotlin).toContain('.commit()')
      expect(kotlin).toContain('could not be read')
    })

    it('keeps the envelope free of Android classes so JVM tests can run it', () => {
      const envelope = text(generate('wearos', true), 'SecureEnvelope.kt')
      expect(envelope).not.toMatch(/import android\./)
      expect(envelope).toContain('import java.util.Base64')
      expect(envelope).not.toContain('android.util.Base64')
      expect(envelope).toContain('interface SecureCipher')
    })

    it('excludes only the values file from cloud backup and device transfer', () => {
      const files = generate('wearos', true)
      const manifest = text(files, MANIFEST)
      expect(manifest).toContain('android:dataExtractionRules="@xml/wear_data_extraction_rules"')
      expect(manifest).toContain('android:fullBackupContent="@xml/wear_backup_rules"')
      const extraction = text(files, 'res/xml/wear_data_extraction_rules.xml')
      expect(extraction).toContain('<cloud-backup>')
      expect(extraction).toContain('<device-transfer>')
      expect(
        extraction.match(/<exclude domain="sharedpref" path="wear_secure_storage.xml" \/>/g),
      ).toHaveLength(2)
      const legacy = text(files, 'res/xml/wear_backup_rules.xml')
      expect(legacy).toContain('<exclude domain="sharedpref" path="wear_secure_storage.xml" />')
      // An <include> would turn the default backup of everything else off.
      expect(extraction).not.toContain('<include')
      expect(legacy).not.toContain('<include')
      // The excluded file is the one the handler writes.
      expect(text(files, KOTLIN_PLUGIN)).toContain('"wear_secure_storage"')
    })

    it('generates the JVM envelope tests', () => {
      const test = text(generate('wearos', true), 'SecureEnvelopeTest.kt')
      for (const name of [
        'roundTripsValues',
        'bindsTheValueToItsKey',
        'rejectsATruncatedEnvelope',
        'rejectsAModifiedEnvelope',
        'rejectsAnUnknownVersionByte',
      ]) {
        expect(test).toContain(`fun ${name}()`)
      }
      expect(test).not.toContain('android.')
    })
  })

  describe('what it does not change', () => {
    const lines = (files: Files, suffix: string) => text(files, suffix)

    it('keeps the permissions, dependencies, entitlements and privacy manifest as they are', () => {
      const off = { watchos: generate('watchos'), wearos: generate('wearos') }
      const on = { watchos: generate('watchos', true), wearos: generate('wearos', true) }
      expect(permissions(lines(on.wearos, MANIFEST))).toEqual(
        permissions(lines(off.wearos, MANIFEST)),
      )
      expect(permissions(lines(on.wearos, MANIFEST))).toEqual([
        'android.permission.INTERNET',
        'android.permission.WAKE_LOCK',
        'android.permission.VIBRATE',
      ])
      expect(lines(on.wearos, 'app/build.gradle')).toBe(lines(off.wearos, 'app/build.gradle'))
      expect(lines(on.wearos, 'app/build.gradle')).not.toContain('security-crypto')
      expect(lines(on.watchos, 'project.yml')).toBe(lines(off.watchos, 'project.yml'))
      expect(lines(on.watchos, 'project.yml')).not.toMatch(/entitlements|keychain/i)
      expect(find(on.watchos, '.entitlements')).toBeUndefined()
      expect(lines(on.watchos, 'PrivacyInfo.xcprivacy')).toBe(
        lines(off.watchos, 'PrivacyInfo.xcprivacy'),
      )
      expect(
        on.watchos.filter(f => !off.watchos.some(o => o.path === f.path)).map(f => f.path),
      ).toEqual(['Sources/WearSecureStoragePlugin.swift'])
    })

    it('adds exactly the documented Android files', () => {
      const added = generate('wearos', true)
        .map(f => f.path)
        .filter(p => !generate('wearos').some(o => o.path === p))
        .sort()
      expect(added).toEqual([
        'app/src/main/java/wearjs/shell/KeystoreCipher.kt',
        'app/src/main/java/wearjs/shell/SecureEnvelope.kt',
        'app/src/main/java/wearjs/shell/WearSecureStoragePlugin.kt',
        'app/src/main/res/xml/wear_backup_rules.xml',
        'app/src/main/res/xml/wear_data_extraction_rules.xml',
        'app/src/test/java/wearjs/shell/SecureEnvelopeTest.kt',
      ])
    })
  })

  describe('wear sync', () => {
    const project = (): string => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-secure-'))
      initProject({ projectDir: dir, appName: 'My Watch App', appId: 'com.example.mywatch' })
      fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
      installWorkspacePlugins(dir)
      return dir
    }
    const setFlag = (dir: string, value: boolean): void => {
      const config = loadConfig(dir)
      config.capabilities = { secureStorage: value }
      writeConfig(dir, config)
    }
    const rules = 'platforms/wearos/app/src/main/res/xml/wear_backup_rules.xml'
    const envelope = 'platforms/wearos/app/src/main/java/wearjs/shell/SecureEnvelope.kt'

    it('adds the files when the flag turns on, removes them when it turns off, and then rewrites nothing', () => {
      const dir = project()
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      expect(fs.existsSync(path.join(dir, rules))).toBe(false)

      setFlag(dir, true)
      syncProject(dir)
      expect(fs.existsSync(path.join(dir, rules))).toBe(true)
      expect(fs.existsSync(path.join(dir, envelope))).toBe(true)
      expect(
        fs.readFileSync(
          path.join(dir, 'platforms/watchos/Sources/WearSecureStoragePlugin.swift'),
          'utf8',
        ),
      ).toContain('runtime.registerPlugin("SecureStorage")')
      // The second sync finds nothing to rewrite.
      expect(syncProject(dir).map(r => r.refreshed)).toEqual([[], []])

      setFlag(dir, false)
      syncProject(dir)
      expect(fs.existsSync(path.join(dir, rules))).toBe(false)
      expect(fs.existsSync(path.join(dir, envelope))).toBe(false)
      expect(
        fs.readFileSync(
          path.join(dir, 'platforms/wearos/app/src/main/AndroidManifest.xml'),
          'utf8',
        ),
      ).not.toContain('fullBackupContent')
      expect(syncProject(dir).map(r => r.refreshed)).toEqual([[], []])
    })

    it('reads the flag from wear.config.json', () => {
      const dir = project()
      setFlag(dir, true)
      expect(fs.readFileSync(path.join(dir, CONFIG_FILE), 'utf8')).toContain(
        '"secureStorage": true',
      )
    })
  })
})
