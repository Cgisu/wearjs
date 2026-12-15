import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { buildProgram } from './index'
import { USAGE_PLACEHOLDERS } from './config'
import { cliVersion } from './version'
import type { ConfigEdit, WearConfig } from './config'
import {
  checkInstalledVersions,
  ENCRYPTION_DOCS_URL,
  Finding,
  isBroadAllowEntry,
  NO_FINDINGS_LINE,
  NOT_CHECKED_LINE,
  readInstalledVersions,
  reviewConfig,
  ReviewInput,
  reviewVersions,
  runDoctor,
} from './commands/doctor-config'

const COMPLETE: WearConfig = {
  appId: 'com.example.app',
  appName: 'App',
  appDir: 'app',
  version: '1.0.0',
  build: 1,
  icon: 'assets/icon.png',
  network: { allow: ['api.example.com'] },
}

const review = (
  overrides: Partial<Omit<ReviewInput, 'config'>> & { config?: Partial<WearConfig> } = {},
): Finding[] => {
  const { config, ...rest } = overrides
  return reviewConfig({
    config: { ...COMPLETE, ...config },
    dependencies: [],
    platforms: { watchos: false, wearos: false },
    trackedFiles: [],
    unknownKeys: [],
    installed: { '@wearjs/core': '0.2.0' },
    cliVersion: '0.2.0',
    ...rest,
  })
}

/** Writes `node_modules/<name>/package.json` under `dir`. */
const installPackage = (dir: string, name: string, version: string): void => {
  const pkgDir = path.join(dir, 'node_modules', ...name.split('/'))
  fs.mkdirSync(pkgDir, { recursive: true })
  fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name, version }))
}

const ids = (findings: Finding[]): string[] => findings.map(finding => finding.id)

/** The store declaration notes of `capabilities.health` alone, in order. */
const HEALTH_NOTES = [
  'store-usage-strings',
  'store-background-modes',
  'store-foreground-services',
  'health-store-declarations',
  'store-data-declarations',
]
const find = (findings: Finding[], id: string): Finding => {
  const found = findings.find(finding => finding.id === id)
  if (!found) throw new Error(`no finding ${id} in ${ids(findings).join(', ')}`)
  return found
}

describe('reviewConfig', () => {
  it('has no findings for a complete, consistent project', () => {
    expect(review()).toEqual([])
  })

  describe('network', () => {
    it('warns when there is no allow list, absent or empty', () => {
      const missing = review({ config: { network: undefined } })
      expect(find(missing, 'network-allow-missing')).toMatchObject({ level: 'warning' })
      expect(find(missing, 'network-allow-missing').fix).toContain('network.allow')
      expect(ids(review({ config: { network: { allow: [] } } }))).toEqual(['network-allow-missing'])
    })

    it('flags wildcards with fewer than two suffix labels, at any depth', () => {
      expect(['*.com', '*', '*.', '*.COM', ' *.io '].map(isBroadAllowEntry)).toEqual(
        Array(5).fill(true),
      )
      expect(
        ['*.example.com', '*.a.example.com', 'api.example.com', 'com', '*.co.uk'].map(
          isBroadAllowEntry,
        ),
      ).toEqual([false, false, false, false, false])
    })

    it('reports broad entries once, naming them', () => {
      const findings = review({
        config: { network: { allow: ['*.com', '*.example.org', '*.io'] } },
      })
      expect(ids(findings)).toEqual(['network-allow-broad'])
      expect(findings[0]).toMatchObject({ level: 'warning' })
      expect(findings[0].message).toContain('"*.com", "*.io"')
      expect(findings[0].message).not.toContain('example.org')
      expect(findings[0].fix).toContain('network.allow')
    })
  })

  describe('capabilities and plugins', () => {
    it('is a problem when health or secureStorage is on without its plugin', () => {
      const findings = review({
        config: { capabilities: { health: true, secureStorage: true } },
        dependencies: [],
      })
      expect(find(findings, 'capability-without-plugin-health')).toMatchObject({ level: 'problem' })
      expect(find(findings, 'capability-without-plugin-health').message).toBe(
        'capabilities.health needs @wearjs/plugin-health in the project\'s dependencies: npm install @wearjs/plugin-health@0.2.0. "wear sync" stops until it is there: the plugin\'s native code is in the package.',
      )
      expect(find(findings, 'capability-without-plugin-health').fix).toContain(
        '@wearjs/plugin-health',
      )
      expect(find(findings, 'capability-without-plugin-secure-storage').fix).toContain(
        'capabilities.secureStorage',
      )
    })

    it('reports haptics and storage without a plugin only when explicitly true', () => {
      expect(review({ config: { capabilities: {} } })).toEqual([])
      expect(
        review({ config: { capabilities: { haptics: true, storage: true } } }).map(f => f.id),
      ).toEqual(['capability-without-plugin-haptics', 'capability-without-plugin-storage'])
    })

    it('names push for the notifications package, and counts a package in devDependencies only as missing', () => {
      const pushed = review({ config: { capabilities: { push: true } }, dependencies: [] })
      expect(find(pushed, 'capability-without-plugin-notifications').path).toEqual([
        'capabilities',
        'push',
      ])
      const dev = review({
        config: { capabilities: { health: true } },
        dependencies: ['@wearjs/plugin-health'],
        devDependencies: ['@wearjs/plugin-health'],
      })
      expect(find(dev, 'capability-without-plugin-health').level).toBe('problem')
    })

    it('does not warn when the capability is explicitly false or the plugin is present', () => {
      expect(review({ config: { capabilities: { health: false, haptics: false } } })).toEqual([])
      expect(
        review({
          config: { capabilities: { health: true } },
          dependencies: ['@wearjs/plugin-health'],
        }).map(f => f.id),
      ).toEqual(HEALTH_NOTES)
    })

    it('is a problem when the plugin is a dependency and the capability is off', () => {
      const findings = review({ dependencies: ['@wearjs/plugin-health'] })
      expect(find(findings, 'plugin-without-capability-health')).toMatchObject({ level: 'problem' })
      expect(find(findings, 'plugin-without-capability-health').fix).toContain(
        '"capabilities.health" to true',
      )
      const secure = review({ dependencies: ['@wearjs/plugin-secure-storage'] })
      expect(find(secure, 'plugin-without-capability-secure-storage').fix).toContain(
        'capabilities.secureStorage',
      )
    })

    it('treats an explicit false for a default-on capability as off', () => {
      const findings = review({
        config: { capabilities: { haptics: false } },
        dependencies: ['@wearjs/plugin-haptics'],
      })
      expect(ids(findings)).toEqual(['plugin-without-capability-haptics'])
      // absent means on, so the plugin is not reported
      expect(review({ dependencies: ['@wearjs/plugin-haptics'] })).toEqual([])
    })

    it('skips the dependency rules when package.json is unreadable', () => {
      expect(
        review({ dependencies: undefined, config: { capabilities: { health: true } } }).map(
          f => f.id,
        ),
      ).toEqual(HEALTH_NOTES)
    })

    it('reviews the health capability: a store reminder, and a team for the HealthKit entitlement', () => {
      const on = { capabilities: { health: true } }
      const findings = review({
        config: on,
        dependencies: ['@wearjs/plugin-health'],
        platforms: { watchos: true, wearos: true },
      })
      expect(find(findings, 'health-store-declarations')).toMatchObject({ level: 'note' })
      expect(find(findings, 'health-store-declarations').fix).toContain('Play Console')
      expect(find(findings, 'health-needs-team')).toMatchObject({ level: 'warning' })
      expect(find(findings, 'health-needs-team').fix).toContain('watchos.teamId')
      const signed = review({
        config: { ...on, watchos: { teamId: 'ABCDE12345' } },
        dependencies: ['@wearjs/plugin-health'],
        platforms: { watchos: true, wearos: true },
      })
      expect(ids(signed)).toEqual(HEALTH_NOTES)
      expect(ids(review({ config: { capabilities: { health: false } } }))).toEqual([])
      // A project without watchOS: nothing about the HealthKit side.
      const wearosOnly = review({
        config: on,
        dependencies: ['@wearjs/plugin-health'],
        platforms: { watchos: false, wearos: true },
      })
      expect(ids(wearosOnly)).toEqual([
        'store-foreground-services',
        'health-store-declarations',
        'store-data-declarations',
      ])
      expect(JSON.stringify(wearosOnly)).not.toMatch(/HealthKit|App Privacy|watchos/)
    })

    it('notes the companion iPhone app when phone-link is on for watchOS', () => {
      const on = { capabilities: { phoneLink: true } }
      const findings = review({
        config: on,
        dependencies: ['@wearjs/plugin-phone-link'],
        platforms: { watchos: true, wearos: true },
      })
      expect(find(findings, 'phone-link-companion')).toMatchObject({ level: 'note' })
      expect(find(findings, 'phone-link-companion').fix).toContain('TestFlight')
      expect(
        ids(
          review({
            config: on,
            dependencies: ['@wearjs/plugin-phone-link'],
            platforms: { watchos: false, wearos: true },
          }),
        ),
      ).toEqual([])
    })

    it('names the ids an external phone app needs, and drops the companion note', () => {
      const findings = review({
        config: { capabilities: { phoneLink: true }, phoneLink: { phoneApp: 'external' } },
        dependencies: ['@wearjs/plugin-phone-link'],
        platforms: { watchos: true, wearos: true },
      })
      expect(ids(findings)).not.toContain('phone-link-companion')
      const external = find(findings, 'phone-link-external-phone-app')
      expect(external).toMatchObject({ level: 'note', path: ['phoneLink', 'phoneApp'] })
      expect(external.fix).toContain(
        `bundle id ${COMPLETE.appId.toLowerCase()} with the watch app embedded`,
      )
      expect(external.fix).toContain(
        `application id ${COMPLETE.appId.toLowerCase()} and the signing key`,
      )
      const wearosOnly = review({
        config: { capabilities: { phoneLink: true }, phoneLink: { phoneApp: 'external' } },
        dependencies: ['@wearjs/plugin-phone-link'],
        platforms: { watchos: false, wearos: true },
      })
      expect(find(wearosOnly, 'phone-link-external-phone-app').fix).not.toContain('iPhone')
      const noPlatform = review({
        config: { capabilities: { phoneLink: true }, phoneLink: { phoneApp: 'external' } },
        dependencies: ['@wearjs/plugin-phone-link'],
      })
      expect(find(noPlatform, 'phone-link-external-phone-app').fix).toContain(
        'names the ids it needs once a platform is added',
      )
    })

    it('notes the App ID capability for Sign in with Apple, and the key without the capability', () => {
      const on = {
        capabilities: { signIn: true },
        watchos: { teamId: 'ABCDE12345', signInWithApple: true },
      }
      const findings = review({
        config: on,
        dependencies: ['@wearjs/plugin-sign-in'],
        platforms: { watchos: true, wearos: false },
      })
      expect(find(findings, 'sign-in-with-apple')).toMatchObject({ level: 'note' })
      expect(find(findings, 'sign-in-with-apple').fix).toContain('.watchkitapp')
      const fix = find(findings, 'sign-in-with-apple').fix
      expect(fix).toContain('Guideline 4.8')
      expect(fix).toContain('limits data collection to the name and email address')
      expect(fix).toContain('keep the email address private')
      expect(fix).toContain('exceptions')
      // Web sign-in alone, or no watchOS platform: no Sign in with Apple note,
      // only the data answers the sign-in calls for.
      expect(
        ids(
          review({
            config: { capabilities: { signIn: true }, watchos: { teamId: 'ABCDE12345' } },
            dependencies: ['@wearjs/plugin-sign-in'],
            platforms: { watchos: true, wearos: true },
          }),
        ),
      ).toEqual(['store-data-declarations'])
      expect(
        ids(
          review({
            config: on,
            dependencies: ['@wearjs/plugin-sign-in'],
            platforms: { watchos: false, wearos: true },
          }),
        ),
      ).toEqual(['store-data-declarations'])
      const unused = review({ config: { watchos: { signInWithApple: true } } })
      expect(find(unused, 'sign-in-with-apple-unused')).toMatchObject({ level: 'warning' })
    })

    it('notes that plain storage is unencrypted unless secure storage is on', () => {
      const findings = review({ dependencies: ['@wearjs/plugin-storage'] })
      expect(find(findings, 'storage-not-encrypted')).toMatchObject({ level: 'note' })
      expect(find(findings, 'storage-not-encrypted').fix).toContain('plugin-secure-storage')
      expect(
        ids(
          review({
            dependencies: ['@wearjs/plugin-storage', '@wearjs/plugin-secure-storage'],
            config: { capabilities: { secureStorage: true } },
          }),
        ),
      ).toEqual([])
      expect(review({ dependencies: [] })).toEqual([])
    })
  })

  describe('store metadata', () => {
    it('notes version, build and icon left at their defaults', () => {
      const findings = review({
        config: { version: undefined, build: undefined, icon: undefined },
      })
      expect(ids(findings)).toEqual(['store-version-default', 'store-icon-default'])
      expect(findings.every(f => f.level === 'note')).toBe(true)
      expect(findings[0].message).toBe(
        'version is not set (1.0.0 is used); build is not set (1 is used).',
      )
      expect(findings[0].fix).toContain('"version" and "build"')
      expect(findings[1].fix).toContain('"icon"')
    })

    it('names only the missing one', () => {
      const findings = review({ config: { build: undefined } })
      expect(findings.map(f => f.message)).toEqual(['build is not set (1 is used).'])
    })
  })

  describe('signing material', () => {
    it('is a problem when keystore.properties or a key file is tracked', () => {
      const findings = review({
        trackedFiles: [
          'app/app.js',
          'platforms/wearos/keystore.properties',
          'keys/upload.JKS',
          'a.keystore',
        ],
      })
      expect(ids(findings)).toEqual(['signing-material-tracked'])
      expect(findings[0].level).toBe('problem')
      expect(findings[0].message).toContain('platforms/wearos/keystore.properties')
      expect(findings[0].message).toContain('keys/upload.JKS')
      expect(findings[0].message).toContain('a.keystore')
      expect(findings[0].fix).toContain('git rm --cached')
    })

    it('is a problem when an Apple key or certificate file is tracked', () => {
      const findings = review({
        trackedFiles: ['app/app.js', 'keys/AuthKey_ABC123DEFG.p8', 'certs/Distribution.P12'],
      })
      expect(ids(findings)).toEqual(['signing-material-tracked'])
      expect(findings[0].message).toBe(
        'git tracks signing material: keys/AuthKey_ABC123DEFG.p8, certs/Distribution.P12.',
      )
    })

    it('ignores other files, and says nothing outside a git repository', () => {
      expect(
        review({ trackedFiles: ['keystore.properties', 'app/jks.js', 'notes.p8.md', 'p12.txt'] }),
      ).toEqual([])
      expect(review({ trackedFiles: undefined })).toEqual([])
    })

    it('warns when the Wear OS copy of google-services.json is tracked', () => {
      const findings = review({
        trackedFiles: ['config/google-services.json', 'platforms/wearos/app/google-services.json'],
      })
      expect(ids(findings)).toEqual(['google-services-tracked'])
      expect(findings[0]).toMatchObject({
        level: 'warning',
        path: ['wearos', 'googleServicesFile'],
      })
      expect(findings[0].message).toContain('platforms/wearos/app/google-services.json')
      expect(findings[0].fix).toContain('git rm --cached platforms/wearos/app/google-services.json')
      // The file wearos.googleServicesFile names is the developer's to place.
      expect(review({ trackedFiles: ['config/google-services.json'] })).toEqual([])
    })

    it('notes a missing team id only when the watchOS project exists', () => {
      const withProject = review({ platforms: { watchos: true, wearos: false } })
      expect(find(withProject, 'watchos-team-missing')).toMatchObject({ level: 'note' })
      expect(find(withProject, 'watchos-team-missing').fix).toContain('watchos.teamId')
      expect(review({ platforms: { watchos: false, wearos: true } })).toEqual([])
      expect(
        review({
          platforms: { watchos: true, wearos: false },
          config: { watchos: { teamId: 'ABCDE12345' } },
        }),
      ).toEqual([])
    })
  })

  describe('encryption declaration', () => {
    it('notes a true declaration with the documentation link, and not false or absent', () => {
      const findings = review({ config: { watchos: { usesNonExemptEncryption: true } } })
      expect(find(findings, 'watchos-encryption-declared')).toMatchObject({ level: 'note' })
      expect(find(findings, 'watchos-encryption-declared').fix).toContain(ENCRYPTION_DOCS_URL)
      expect(review({ config: { watchos: { usesNonExemptEncryption: false } } })).toEqual([])
    })
  })

  describe('links', () => {
    const wearos = { watchos: false, wearos: true }
    const schemes = { links: { schemes: ['myapp', 'tempo'] } }

    it('notes that another app can declare the same scheme when the project has Wear OS', () => {
      const findings = review({ config: schemes, platforms: wearos })
      expect(ids(findings)).toEqual(['links-scheme-shared'])
      expect(find(findings, 'links-scheme-shared')).toMatchObject({
        level: 'note',
        path: ['links', 'schemes'],
        message:
          'links.schemes declares "myapp", "tempo"; another app can declare the same scheme, so a link may reach that app or offer a choice.',
      })
    })

    it('notes that only the Wear OS shell reads links without that platform', () => {
      for (const platforms of [
        { watchos: false, wearos: false },
        { watchos: true, wearos: false },
      ]) {
        const findings = review({ config: schemes, platforms })
        expect(ids(findings).filter(id => id.startsWith('links-'))).toEqual(['links-wear-os-only'])
        expect(find(findings, 'links-wear-os-only')).toMatchObject({
          level: 'note',
          path: ['links', 'schemes'],
          message:
            'links.schemes is set and the project has no Wear OS platform; only the Wear OS shell reads links.',
        })
      }
    })

    it('says nothing without schemes', () => {
      for (const links of [{ schemes: [] }, {}]) {
        expect(review({ config: { links }, platforms: wearos })).toEqual([])
        expect(review({ config: { links } })).toEqual([])
      }
    })
  })

  it('folds unknown keys in as warnings', () => {
    const findings = review({ unknownKeys: ['a.b is not a known wear.config.json key'] })
    expect(findings).toEqual([
      expect.objectContaining({ id: 'unknown-config-key', level: 'warning' }),
    ])
  })

  it('orders problems, then warnings, then notes, keeping the rule order inside a level', () => {
    const findings = review({
      config: { network: undefined, icon: undefined },
      dependencies: ['@wearjs/plugin-health'],
      trackedFiles: ['platforms/wearos/keystore.properties'],
      unknownKeys: ['x is not a known wear.config.json key'],
    })
    expect(ids(findings)).toEqual([
      'plugin-without-capability-health',
      'signing-material-tracked',
      'network-allow-missing',
      'unknown-config-key',
      'store-icon-default',
    ])
    expect(findings.map(f => f.level)).toEqual(['problem', 'problem', 'warning', 'warning', 'note'])
  })

  it('points each finding at the key it is about, and leaves the path out otherwise', () => {
    const findings = review({
      config: {
        network: { allow: ['*.com'] },
        version: undefined,
        icon: undefined,
        capabilities: { health: true, phoneLink: true, signIn: false, haptics: true },
        watchos: { usesNonExemptEncryption: true, signInWithApple: true },
      },
      dependencies: ['@wearjs/plugin-storage', '@wearjs/plugin-attestation'],
      platforms: { watchos: true, wearos: false },
      trackedFiles: ['a.jks'],
      unknownKeys: [
        'plain text',
        { message: 'watchos.team.id is not a known key', path: ['watchos', 'team.id'] },
      ],
    })
    const paths = findings.map(finding => [finding.id, finding.path])
    expect(paths).toEqual(
      expect.arrayContaining([
        ['network-allow-broad', ['network', 'allow']],
        ['capability-without-plugin-health', ['capabilities', 'health']],
        ['capability-without-plugin-haptics', ['capabilities', 'haptics']],
        ['plugin-without-capability-attestation', ['capabilities', 'attestation']],
        ['health-store-declarations', ['capabilities', 'health']],
        ['health-needs-team', ['watchos', 'teamId']],
        ['phone-link-companion', ['capabilities', 'phoneLink']],
        ['sign-in-with-apple-unused', ['watchos', 'signInWithApple']],
        ['store-version-default', ['version']],
        ['store-icon-default', ['icon']],
        ['watchos-team-missing', ['watchos', 'teamId']],
        ['watchos-encryption-declared', ['watchos', 'usesNonExemptEncryption']],
        ['unknown-config-key', ['watchos', 'team.id']],
        ['storage-not-encrypted', ['capabilities', 'secureStorage']],
      ]),
    )
    const withoutPath = findings.filter(finding => !('path' in finding)).map(finding => finding.id)
    expect(withoutPath.sort()).toEqual(['signing-material-tracked', 'unknown-config-key'].sort())
    expect(find(findings, 'unknown-config-key').message).toBe('plain text')
    expect(find(review({ config: { network: undefined } }), 'network-allow-missing').path).toEqual([
      'network',
      'allow',
    ])
    expect(find(review({ config: { build: undefined } }), 'store-version-default').path).toEqual([
      'build',
    ])
    expect(
      find(
        review({
          config: { capabilities: { signIn: true }, watchos: { signInWithApple: true } },
          platforms: { watchos: true, wearos: false },
          dependencies: ['@wearjs/plugin-sign-in'],
        }),
        'sign-in-with-apple',
      ).path,
    ).toEqual(['watchos', 'signInWithApple'])
  })

  it('gives every finding a kebab-case id and a one-line message and fix', () => {
    const findings = review({
      config: {
        network: { allow: ['*.com'] },
        version: undefined,
        icon: undefined,
        capabilities: { health: true, haptics: true },
        watchos: { usesNonExemptEncryption: true },
      },
      dependencies: ['@wearjs/plugin-storage', '@wearjs/plugin-secure-storage'],
      platforms: { watchos: true, wearos: true },
      trackedFiles: ['a.jks'],
      unknownKeys: ['x is not a known wear.config.json key'],
    })
    expect(findings.length).toBeGreaterThan(8)
    for (const finding of findings) {
      expect(finding.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      expect(finding.message).not.toContain('\n')
      expect(finding.fix).not.toContain('\n')
    }
  })
})

/** `edits` carried out on a plain object, the way an editor changes the file. */
const applyConfigEdits = (config: object, edits: readonly ConfigEdit[]): object => {
  const copy = JSON.parse(JSON.stringify(config)) as Record<string, unknown>
  for (const edit of edits) {
    let node: Record<string, unknown> = copy
    for (const key of edit.path.slice(0, -1)) {
      node[String(key)] ??= {}
      node = node[String(key)] as Record<string, unknown>
    }
    const last = String(edit.path[edit.path.length - 1])
    if ('remove' in edit) {
      delete node[last]
    } else {
      node[last] = edit.value
    }
  }
  return copy
}

describe('reviewVersions', () => {
  const versions = (
    installed: Record<string, string> | undefined,
    cliVersion: string,
    devDependencies: string[] = [],
  ): Finding[] => reviewVersions({ installed, cliVersion, devDependencies })

  it('has no finding when every package has the version of the CLI', () => {
    expect(
      versions({ '@wearjs/core': '0.2.0-alpha.1', '@wearjs/ui': '0.2.0-alpha.1' }, '0.2.0-alpha.1'),
    ).toEqual([])
  })

  it('is a problem before 1.0 when any part of a version differs, the pre-release tag included', () => {
    const [finding] = versions(
      {
        '@wearjs/core': '0.2.0-alpha.1',
        '@wearjs/ui': '0.2.0-alpha.2',
        '@wearjs/plugin-health': '0.2.1',
        '@wearjs/cli': '0.1.0',
      },
      '0.2.0-alpha.1',
      ['@wearjs/cli'],
    )
    expect(finding).toEqual({
      id: 'versions-mixed',
      level: 'problem',
      message:
        '@wearjs packages of different versions are installed: @wearjs/cli@0.1.0, @wearjs/plugin-health@0.2.1, @wearjs/ui@0.2.0-alpha.2 with @wearjs/cli@0.2.0-alpha.1. The script and the native shell would speak different protocols.',
      fix: 'Install one version of every @wearjs package: npm install @wearjs/cli@0.2.0-alpha.1 @wearjs/plugin-health@0.2.0-alpha.1 @wearjs/ui@0.2.0-alpha.1',
      fixes: [
        {
          title: 'Set every @wearjs package to 0.2.0-alpha.1 in package.json',
          edits: [
            {
              file: 'package.json',
              path: ['devDependencies', '@wearjs/cli'],
              value: '0.2.0-alpha.1',
            },
            {
              file: 'package.json',
              path: ['dependencies', '@wearjs/plugin-health'],
              value: '0.2.0-alpha.1',
            },
            { file: 'package.json', path: ['dependencies', '@wearjs/ui'], value: '0.2.0-alpha.1' },
          ],
        },
      ],
    })
    expect(versions({ '@wearjs/core': '0.2.1' }, '0.2.0').map(f => f.id)).toEqual([
      'versions-mixed',
    ])
  })

  it('from 1.0 on: a different major or minor is a problem, a different patch a note', () => {
    expect(versions({ '@wearjs/core': '1.3.0', '@wearjs/ui': '1.2.0' }, '1.2.0')).toEqual([
      expect.objectContaining({ id: 'versions-mixed', level: 'problem' }),
    ])
    expect(versions({ '@wearjs/core': '2.2.0' }, '1.2.0')[0].id).toBe('versions-mixed')
    expect(versions({ '@wearjs/core': '1.2.3', '@wearjs/ui': '1.2.0' }, '1.2.0')).toEqual([
      {
        id: 'versions-patch',
        level: 'note',
        message:
          '@wearjs packages differ in patch version: @wearjs/core@1.2.3 with @wearjs/cli@1.2.0.',
        fix: 'Install the same patch version to stay on a tested combination.',
      },
    ])
  })

  it('treats a version it cannot read as different', () => {
    expect(versions({ '@wearjs/core': 'workspace:*' }, '1.2.0')[0].id).toBe('versions-mixed')
  })

  it('warns when the installed packages cannot be read, or @wearjs/core is not among them', () => {
    const unreadable = {
      id: 'versions-unreadable',
      level: 'warning',
      message:
        'The installed @wearjs packages could not be read, so their versions were not compared.',
      fix: "Run the package manager's install in the project.",
    }
    expect(versions(undefined, '0.2.0')).toEqual([unreadable])
    expect(versions({}, '0.2.0')).toEqual([unreadable])
    expect(versions({ '@wearjs/ui': '0.1.0' }, '0.2.0').map(f => f.id)).toEqual([
      'versions-unreadable',
      'versions-mixed',
    ])
  })

  it('is part of the configuration review, problems first', () => {
    expect(
      ids(review({ installed: { '@wearjs/core': '0.1.0' }, config: { network: undefined } })),
    ).toEqual(['versions-mixed', 'network-allow-missing'])
  })
})

describe('installed versions on disk', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-versions-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('reads the listed @wearjs packages and the runtime packages, from the project upwards', () => {
    const project = path.join(dir, 'apps', 'watch')
    fs.mkdirSync(project, { recursive: true })
    installPackage(dir, '@wearjs/core', '0.2.0')
    installPackage(project, '@wearjs/ui', '0.2.0')
    installPackage(project, '@wearjs/plugin-health', '0.1.0')
    installPackage(project, 'left-pad', '1.0.0')
    expect(readInstalledVersions(project, ['@wearjs/plugin-health', 'left-pad'])).toEqual({
      '@wearjs/core': '0.2.0',
      '@wearjs/ui': '0.2.0',
      '@wearjs/plugin-health': '0.1.0',
    })
  })

  it('follows a linked package to its real directory', () => {
    const real = path.join(dir, 'store', 'core')
    fs.mkdirSync(real, { recursive: true })
    fs.writeFileSync(
      path.join(real, 'package.json'),
      JSON.stringify({ name: '@wearjs/core', version: '0.3.0' }),
    )
    fs.mkdirSync(path.join(dir, 'node_modules', '@wearjs'), { recursive: true })
    fs.symlinkSync(real, path.join(dir, 'node_modules', '@wearjs', 'core'), 'dir')
    expect(readInstalledVersions(dir)).toEqual({ '@wearjs/core': '0.3.0' })
  })

  it('is undefined without node_modules', () => {
    expect(readInstalledVersions(dir)).toBeUndefined()
  })

  it('stops a command on mixed versions with the message and the fix, and warns otherwise', () => {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { '@wearjs/core': '*', '@wearjs/ui': '*' } }),
    )
    installPackage(dir, '@wearjs/core', '0.2.0')
    installPackage(dir, '@wearjs/ui', '0.1.0')
    expect(() => checkInstalledVersions(dir, { stop: true, cliVersion: '0.2.0' })).toThrow(
      '@wearjs packages of different versions are installed: @wearjs/ui@0.1.0 with @wearjs/cli@0.2.0. The script and the native shell would speak different protocols. Install one version of every @wearjs package: npm install @wearjs/ui@0.2.0',
    )
    expect(checkInstalledVersions(dir, { stop: false, cliVersion: '0.2.0' })).toEqual([
      expect.stringContaining('@wearjs/ui@0.1.0 with @wearjs/cli@0.2.0'),
    ])
    installPackage(dir, '@wearjs/ui', '0.2.0')
    expect(checkInstalledVersions(dir, { stop: true, cliVersion: '0.2.0' })).toEqual([])
    fs.rmSync(path.join(dir, 'node_modules'), { recursive: true })
    expect(checkInstalledVersions(dir, { stop: true, cliVersion: '0.2.0' })).toEqual([
      "The installed @wearjs packages could not be read, so their versions were not compared. Run the package manager's install in the project.",
    ])
  })
})

describe('edits', () => {
  it('turns on the capability a dependency needs', () => {
    const finding = find(
      review({ dependencies: ['@wearjs/plugin-health'] }),
      'plugin-without-capability-health',
    )
    expect(finding.edits).toEqual([{ path: ['capabilities', 'health'], value: true }])
  })

  it('adds a missing motion or location usage description as placeholder text', () => {
    const findings = review({
      config: { capabilities: { motion: true, location: true } },
      platforms: { watchos: true, wearos: false },
    }).filter(finding => finding.id === 'watchos-usage-description-missing')
    expect(findings.map(finding => [finding.path, finding.edits])).toEqual([
      [
        ['watchos', 'motionUsageDescription'],
        [
          {
            path: ['watchos', 'motionUsageDescription'],
            value: USAGE_PLACEHOLDERS.motionUsageDescription,
          },
        ],
      ],
      [
        ['watchos', 'locationUsageDescription'],
        [
          {
            path: ['watchos', 'locationUsageDescription'],
            value: USAGE_PLACEHOLDERS.locationUsageDescription,
          },
        ],
      ],
    ])
    expect(findings.every(finding => finding.level === 'problem')).toBe(true)
    // Only for the watchOS project, and not once the text is there.
    expect(ids(review({ config: { capabilities: { motion: true } } }))).not.toContain(
      'watchos-usage-description-missing',
    )
    expect(
      ids(
        review({
          config: {
            capabilities: { motion: true },
            watchos: { motionUsageDescription: 'Counts your steps.' },
          },
          platforms: { watchos: true, wearos: false },
        }),
      ),
    ).not.toContain('watchos-usage-description-missing')
  })

  it('leaves them out where the fix has alternatives or needs a command', () => {
    const findings = review({
      config: {
        capabilities: { health: true, storage: true },
        watchos: {
          signInWithApple: true,
          healthShareUsageDescription: 'x',
          healthUpdateUsageDescription: 'y',
        },
      },
      dependencies: ['@wearjs/plugin-storage'],
      platforms: { watchos: true, wearos: false },
      trackedFiles: ['platforms/wearos/release.jks'],
      unknownKeys: [{ message: 'x', path: ['watchos', 'teamID'] }],
    })
    for (const id of [
      'capability-without-plugin-health',
      'sign-in-with-apple-unused',
      'storage-not-encrypted',
      'signing-material-tracked',
      'unknown-config-key',
      'health-needs-team',
    ]) {
      expect(find(findings, id).edits).toBeUndefined()
    }
  })

  it('offers two alternatives for a capability without its plugin, each of which removes the finding', () => {
    const range = `^${cliVersion()}`
    const input = { config: { capabilities: { health: true } }, dependencies: [] as string[] }
    const finding = find(review(input), 'capability-without-plugin-health')
    expect(finding.edits).toBeUndefined()
    expect(finding.fixes).toEqual([
      {
        title: 'Turn off capabilities.health',
        edits: [{ path: ['capabilities', 'health'], value: false }],
      },
      {
        title: 'Add @wearjs/plugin-health to package.json',
        edits: [
          { file: 'package.json', path: ['dependencies', '@wearjs/plugin-health'], value: range },
        ],
      },
    ])
    const [off, add] = finding.fixes ?? []
    const config = applyConfigEdits({ ...COMPLETE, ...input.config }, off.edits)
    expect(ids(review({ config: config as Partial<WearConfig> }))).not.toContain(finding.id)
    const pkg = applyConfigEdits({ dependencies: {} }, add.edits) as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies).toEqual({ '@wearjs/plugin-health': range })
    expect(ids(review({ ...input, dependencies: Object.keys(pkg.dependencies) }))).not.toContain(
      finding.id,
    )
    // Every other finding has one outcome or none.
    const others = review({
      config: { capabilities: { location: true } },
      dependencies: ['@wearjs/plugin-motion', '@wearjs/plugin-location'],
      platforms: { watchos: true, wearos: false },
    })
    expect(others.filter(other => other.fixes)).toEqual([])
  })

  it('removes the finding they belong to once applied', () => {
    const cases: { config: Partial<WearConfig>; dependencies?: string[] }[] = [
      { config: {}, dependencies: ['@wearjs/plugin-motion'] },
      { config: { capabilities: { location: true } } },
    ]
    for (const { config, dependencies = [] } of cases) {
      const input = {
        config,
        dependencies,
        platforms: { watchos: true, wearos: false },
      }
      const before = review(input).filter(finding => finding.edits)
      expect(before).not.toEqual([])
      for (const finding of before) {
        const fixed = applyConfigEdits({ ...COMPLETE, ...config }, finding.edits ?? [])
        const after = review({ ...input, config: fixed as Partial<WearConfig> })
        const same = (other: Finding): boolean =>
          other.id === finding.id && JSON.stringify(other.path) === JSON.stringify(finding.path)
        expect(after.filter(same)).toEqual([])
      }
    }
  })
})

describe('wear doctor', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-doctor-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  // The installed @wearjs/core has the version of the CLI, so the version rule finds nothing.
  const writeProject = (config: object, pkg: object = { name: 'x', dependencies: {} }): void => {
    fs.writeFileSync(path.join(dir, 'wear.config.json'), JSON.stringify(config))
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg))
    installPackage(dir, '@wearjs/core', cliVersion())
  }
  const run = (options: { json?: boolean } = {}, tracked: string[] | undefined = []) =>
    runDoctor(
      dir,
      {
        checker: command => command === 'gradle',
        nodeVersion: 'v22.1.0',
        listTracked: () => tracked,
      },
      options,
    )

  it('reports mixed @wearjs versions from node_modules', () => {
    writeProject(COMPLETE, { dependencies: { '@wearjs/plugin-haptics': '*' } })
    installPackage(dir, '@wearjs/plugin-haptics', '0.0.1')
    const { lines, exitCode } = run()
    expect(lines.join('\n')).toContain(
      `[versions-mixed] @wearjs packages of different versions are installed: @wearjs/plugin-haptics@0.0.1 with @wearjs/cli@${cliVersion()}.`,
    )
    expect(exitCode).toBe(1)
    const compared = runDoctor(
      dir,
      { checker: () => true, nodeVersion: 'v22.1.0', listTracked: () => [], cliVersion: '0.0.1' },
      { json: true },
    )
    expect(JSON.parse(compared.lines[0]).config.map((f: Finding) => f.id)).toContain(
      'versions-mixed',
    )
  })

  it('asks for no NDK or CMake, also for a project whose Wear OS shell runs QuickJS', () => {
    // The shell carries prebuilt libraries (assets/wearos-engine).
    writeProject({ ...COMPLETE, wearos: { engine: 'quickjs' } })
    const { lines } = runDoctor(
      dir,
      { checker: () => true, nodeVersion: 'v22.1.0', listTracked: () => [] },
      {},
    )
    expect(lines.join('\n')).not.toMatch(/ndk|cmake|sdkmanager/i)
  })

  it('prints the toolchain checks, then the Configuration section', () => {
    writeProject({ ...COMPLETE })
    const { lines, exitCode } = run()
    expect(lines[0]).toContain('node v22.1.0 (>= 22 required)')
    expect(lines.some(line => line.includes('[wearos] gradle'))).toBe(true)
    const at = lines.indexOf('Configuration')
    expect(at).toBeGreaterThan(1)
    expect(lines.slice(at)).toEqual(['Configuration', NO_FINDINGS_LINE])
    expect(exitCode).toBe(0)
  })

  it('groups findings by level, each with a fix line', () => {
    writeProject(
      {
        ...COMPLETE,
        network: undefined,
        icon: undefined,
        capabilities: { health: true },
        watchos: {
          healthShareUsageDescription: 'Reads your heart rate.',
          healthUpdateUsageDescription: 'Saves your workout.',
        },
      },
      { dependencies: { '@wearjs/plugin-secure-storage': '*' } },
    )
    const { lines } = run()
    const section = lines.slice(lines.indexOf('Configuration'))
    const headings = section.filter(line => /^(Problems|Warnings|Notes) \(\d+\)$/.test(line))
    expect(headings).toEqual(['Problems (2)', 'Warnings (1)', 'Notes (6)'])
    const fixes = section.filter(line => line.trimStart().startsWith('fix: '))
    expect(fixes).toHaveLength(9)
    const problems = section
      .slice(section.indexOf('Problems (2)') + 1, section.indexOf('Warnings (1)'))
      .join('\n')
    expect(problems).toContain('[capability-without-plugin-health]')
    expect(problems).toContain('[plugin-without-capability-secure-storage]')
  })

  it('exits 1 for a problem finding only', () => {
    writeProject(COMPLETE)
    expect(run({}, ['platforms/wearos/keystore.properties']).exitCode).toBe(1)
    writeProject({ ...COMPLETE, network: undefined, icon: undefined })
    expect(run().exitCode).toBe(0)
  })

  it('does not change the exit code for a missing toolchain', () => {
    writeProject(COMPLETE)
    const result = runDoctor(dir, { checker: () => false, nodeVersion: 'v18.0.0' }, {})
    expect(result.lines[0]).toContain('node v18.0.0')
    expect(result.exitCode).toBe(0)
  })

  it('reports an invalid configuration as a problem', () => {
    fs.writeFileSync(path.join(dir, 'wear.config.json'), '{ "appId": 1 }')
    const { lines, exitCode } = run()
    expect(lines.join('\n')).toContain('[config-invalid]')
    expect(exitCode).toBe(1)
  })

  it('gives an invalid configuration the path of the key it is about, when there is one', () => {
    const invalid = (config: object): Finding[] => {
      writeProject(config)
      return JSON.parse(run({ json: true }).lines[0]).config
    }
    expect(invalid({ ...COMPLETE, watchos: { teamId: 'x' } })).toEqual([
      expect.objectContaining({ id: 'config-invalid', path: ['watchos', 'teamId'] }),
    ])
    expect(invalid({ ...COMPLETE, appName: undefined })[0].path).toEqual(['appName'])
    expect(
      invalid({ ...COMPLETE, network: { allow: ['api.example.com', 'http://x'] } })[0].path,
    ).toEqual(['network', 'allow', 1])
    expect(
      invalid({ ...COMPLETE, capabilities: { push: true, notifications: false } })[0].path,
    ).toEqual(['capabilities', 'push'])
    fs.writeFileSync(path.join(dir, 'wear.config.json'), '{ "appId": ')
    const [notJson] = JSON.parse(run({ json: true }).lines[0]).config
    expect(notJson.id).toBe('config-invalid')
    expect('path' in notJson).toBe(false)
  })

  it('gives an invalid configuration edits when the correction is mechanical', () => {
    const invalid = (config: object): Finding[] => {
      writeProject(config)
      return JSON.parse(run({ json: true }).lines[0]).config
    }
    // The texts are required in a project that has watchOS.
    fs.mkdirSync(path.join(dir, 'platforms', 'watchos'), { recursive: true })
    const [health] = invalid({ ...COMPLETE, capabilities: { health: true } })
    expect(health).toMatchObject({
      id: 'config-invalid',
      path: ['watchos', 'healthShareUsageDescription'],
      fix: 'Add "healthShareUsageDescription" and "healthUpdateUsageDescription" under "watchos" in wear.config.json, saying what the app reads or saves and why.',
      edits: [
        {
          path: ['watchos', 'healthShareUsageDescription'],
          value: USAGE_PLACEHOLDERS.healthShareUsageDescription,
        },
        {
          path: ['watchos', 'healthUpdateUsageDescription'],
          value: USAGE_PLACEHOLDERS.healthUpdateUsageDescription,
        },
      ],
    })
    // Applied, the placeholder is refused until it is replaced, at its key.
    const fixed = applyConfigEdits(
      { ...COMPLETE, capabilities: { health: true } },
      health.edits ?? [],
    )
    const placeholder = invalid(fixed)[0]
    expect(placeholder).toMatchObject({
      id: 'config-invalid',
      path: ['watchos', 'healthShareUsageDescription'],
      fix: 'Replace the text of "healthShareUsageDescription" under "watchos" in wear.config.json with your own words.',
    })
    expect(placeholder.edits).toBeUndefined()
    const push = invalid({ ...COMPLETE, capabilities: { push: true, notifications: false } })[0]
    expect(push.edits).toEqual([{ path: ['capabilities', 'notifications'], remove: true }])
    expect(push.fix).toBe('Remove "notifications": false from "capabilities" in wear.config.json.')
    const team = invalid({ ...COMPLETE, watchos: { teamId: 'x' } })[0]
    expect(team.fix).toBe('Correct wear.config.json; every wear command reads it.')
    expect('edits' in team).toBe(false)
  })

  it('does not ask for the watchOS texts of a project without watchOS', () => {
    const config = { ...COMPLETE, capabilities: { health: true, motion: true, location: true } }
    writeProject(config)
    const without = JSON.parse(run({ json: true }).lines[0]).config as Finding[]
    expect(without.map(finding => finding.id)).not.toContain('config-invalid')
    expect(without.map(finding => finding.id)).not.toContain('watchos-usage-description-missing')
    // With platforms/watchos the same file is invalid, at the first missing text.
    fs.mkdirSync(path.join(dir, 'platforms', 'watchos'), { recursive: true })
    const [invalid] = JSON.parse(run({ json: true }).lines[0]).config as Finding[]
    expect(invalid).toMatchObject({
      id: 'config-invalid',
      path: ['watchos', 'healthShareUsageDescription'],
    })
  })

  it('refuses placeholder text in each usage description', () => {
    for (const key of Object.keys(USAGE_PLACEHOLDERS) as (keyof typeof USAGE_PLACEHOLDERS)[]) {
      writeProject({
        ...COMPLETE,
        watchos: {
          healthShareUsageDescription: 'Reads your heart rate.',
          healthUpdateUsageDescription: 'Saves your runs.',
          [key]: `  ${USAGE_PLACEHOLDERS[key]} (edited)`,
        },
        capabilities: { health: true },
      })
      const [finding] = JSON.parse(run({ json: true }).lines[0]).config
      expect(finding).toMatchObject({ id: 'config-invalid', path: ['watchos', key] })
    }
  })

  it('gives an unknown key its path in the JSON output', () => {
    writeProject({ ...COMPLETE, watchos: { teamID: 'ABCDE12345' } })
    const { config } = JSON.parse(run({ json: true }).lines[0])
    expect(config).toEqual([
      {
        id: 'unknown-config-key',
        level: 'warning',
        message:
          'watchos.teamID is not a known wear.config.json key; did you mean "watchos.teamId"?',
        fix: 'Correct or remove the key in wear.config.json; the CLI ignores it.',
        path: ['watchos', 'teamID'],
      },
    ])
  })

  it('says so when there is no wear.config.json', () => {
    const { lines, exitCode } = run()
    expect(lines.slice(-2)).toEqual(['Configuration', NOT_CHECKED_LINE])
    expect(exitCode).toBe(0)
  })

  it('prints only { tools, config } with --json', () => {
    writeProject({ ...COMPLETE, network: undefined })
    const { lines } = run({ json: true })
    expect(lines).toHaveLength(1)
    const parsed = JSON.parse(lines[0])
    expect(Object.keys(parsed)).toEqual(['tools', 'config'])
    expect(parsed.tools[0]).toMatchObject({ platform: 'node', command: 'node', ok: true })
    expect(parsed.tools.some((t: { command: string }) => t.command === 'gradle')).toBe(true)
    expect(parsed.config).toEqual([
      expect.objectContaining({
        id: 'network-allow-missing',
        level: 'warning',
        message: expect.any(String),
        fix: expect.any(String),
      }),
    ])
  })

  it('reads dependencies and tracked files from the project, with git injected or real', () => {
    writeProject(COMPLETE, { dependencies: { '@wearjs/plugin-health': '*' } })
    expect(run().lines.join('\n')).toContain('[plugin-without-capability-health]')
    // Real git: not a repository gives no rule, a tracked keystore gives the problem.
    const real = (): string[] =>
      runDoctor(dir, { checker: () => true, nodeVersion: 'v22.0.0' }, { json: true }).lines
    const gitless = JSON.parse(real()[0]).config.map((f: Finding) => f.id)
    expect(gitless).not.toContain('signing-material-tracked')
    const git = (...args: string[]): void => {
      execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    }
    git('init', '-q')
    fs.mkdirSync(path.join(dir, 'platforms', 'wearos'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'platforms', 'wearos', 'keystore.properties'), 'x=y\n')
    git('add', '.')
    expect(JSON.parse(real()[0]).config.map((f: Finding) => f.id)).toContain(
      'signing-material-tracked',
    )
  })

  it('registers the command with a --json option', () => {
    const command = buildProgram(dir).commands.find(c => c.name() === 'doctor')
    expect(command?.options.map(o => o.long)).toEqual(['--json'])
  })
})
