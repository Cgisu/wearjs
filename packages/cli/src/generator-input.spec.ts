import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { addPlatform } from './commands/add'
import { ConfigError, validateConfig } from './config'
import { getPlatformDefinition } from './platforms'
import type { WearConfig } from './config'
import { workspacePlugins } from '../test/workspace-plugins'

const hostile = ['Tom & Jerry', 'A<B>C', 'Say "hi"', "It's", 'Run: now', 'Item #1', 'a\\b']

const generate = (platform: string, config: WearConfig) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-gen-'))
  return getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: dir,
    config,
    platformDir: path.join(dir, 'platforms', platform),
  })
}

const content = (files: ReturnType<typeof generate>, file: string): string =>
  files.find(f => f.path === file)!.content as string

const base: WearConfig = {
  appId: 'com.example.app',
  appName: 'App',
  appDir: 'app',
  capabilities: { health: true },
  watchos: {
    healthShareUsageDescription: 'Reads your heart rate.',
    healthUpdateUsageDescription: 'Saves your workout.',
  },
}

/** An XML attribute value is well formed: no raw `<`, `"`, or stray `&`. */
const validAttribute = (value: string): boolean =>
  /^([^<&"]|&(amp|lt|gt|quot|apos|#10);)*$/.test(value)

const decodeXml = (value: string): string =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')

describe('generator input handling', () => {
  it.each(hostile)('escapes app name %j in the Wear OS manifest', name => {
    const files = generate('wearos', { ...base, appName: name })
    const manifest = content(files, 'app/src/main/AndroidManifest.xml')
    const label = /android:label="([^"]*)"/.exec(manifest)![1]
    expect(validAttribute(label)).toBe(true)
    expect(decodeXml(label)).toBe(name)
    // The label is the only attribute taking the name; the rest stays intact.
    expect(manifest).toContain('android.permission.BODY_SENSORS')
  })

  it.each(hostile)('emits app name %j as double-quoted YAML in project.yml', name => {
    const yml = content(generate('watchos', { ...base, appName: name }), 'project.yml')
    const display = /CFBundleDisplayName: (".*")$/m.exec(yml)![1]
    expect(JSON.parse(display)).toBe(name)
  })

  it.each(hostile)('emits usage description %j as double-quoted YAML in project.yml', text => {
    const yml = content(
      generate('watchos', {
        ...base,
        watchos: { healthShareUsageDescription: text, healthUpdateUsageDescription: `${text}!` },
      }),
      'project.yml',
    )
    const share = /NSHealthShareUsageDescription: (".*")$/m.exec(yml)![1]
    const update = /NSHealthUpdateUsageDescription: (".*")$/m.exec(yml)![1]
    expect(JSON.parse(share)).toBe(text)
    expect(JSON.parse(update)).toBe(`${text}!`)
  })

  it('keeps settings.gradle a valid single-quoted Groovy string', () => {
    const gradle = content(
      generate('wearos', { ...base, appName: "It's a <Tom & Jerry: Run> \\ app" }),
      'settings.gradle',
    )
    const line = gradle.split('\n').find(l => l.startsWith('rootProject.name'))!
    expect(line).toBe("rootProject.name = 'It\\'s a -Tom & Jerry- Run- - app'")
  })

  it('validates the watchOS bundle id', () => {
    const config = { appId: 'com.example.app', appName: 'A', appDir: 'app' }
    expect(() =>
      validateConfig({ ...config, watchos: { bundleId: 'com.my-co.app' } }),
    ).not.toThrow()
    expect(() => validateConfig({ ...config, watchos: { bundleId: 'com.my_co.app' } })).toThrow(
      /watchos\.bundleId/,
    )
    expect(() => validateConfig({ ...config, watchos: { bundleId: 'com..app' } })).toThrow(
      ConfigError,
    )
  })

  it('validates the Wear OS application id and suggests a fix', () => {
    const config = { appId: 'com.example.app', appName: 'A', appDir: 'app' }
    expect(() =>
      validateConfig({ ...config, wearos: { applicationId: 'com.my_co.app' } }),
    ).not.toThrow()
    expect(() => validateConfig({ ...config, wearos: { applicationId: 'com.my-co.app' } })).toThrow(
      /e\.g\. "com\.my_co\.app"/,
    )
    expect(() => validateConfig({ ...config, wearos: { applicationId: 'com.1st.app' } })).toThrow(
      /wearos\.applicationId/,
    )
  })

  it('fails Wear OS generation when the derived application id has a hyphen', () => {
    const config = { ...base, appId: 'com.my-company.app' }
    expect(() => generate('wearos', config)).toThrow(/"applicationId": "com\.my_company\.app"/)
    expect(() => generate('wearos', config)).toThrow(ConfigError)
    // The same app id is fine for watchOS, and for Wear OS once overridden.
    expect(() => generate('watchos', config)).not.toThrow()
    expect(() =>
      generate('wearos', { ...config, wearos: { applicationId: 'com.my_company.app' } }),
    ).not.toThrow()
  })

  it('leaves no partial platform directory when generation fails', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-gen-'))
    initProject({ projectDir: dir, appName: 'A', appId: 'com.my-company.app' })
    expect(() => addPlatform(dir, 'wearos')).toThrow(/applicationId/)
    expect(fs.existsSync(path.join(dir, 'platforms/wearos'))).toBe(false)
  })
})
