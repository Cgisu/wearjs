import { listedFiles, parseVersion, platformState } from './platformstate'
import type { ProjectFacts } from './platformstate'

const project = (over: Partial<ProjectFacts> = {}): ProjectFacts => ({
  configMtimeMs: 1000,
  configHash: 'now',
  ...over,
})
const generated = { cliVersion: '0.2.0', files: ['a.swift'] }

describe('platformState', () => {
  it('tells a platform that is not added, or has no generated list', () => {
    expect(platformState({ exists: false }, project())).toBe('not-added')
    expect(platformState({ exists: true }, project())).toBe('not-generated')
  })

  it('is synced when the last sync the extension ran saw this configuration', () => {
    expect(
      platformState(
        { exists: true, generated, newestGeneratedMs: 10 },
        project({ syncedConfigHash: 'now' }),
      ),
    ).toBe('synced')
  })

  it('is synced when a generated file is newer than the configuration', () => {
    expect(platformState({ exists: true, generated, newestGeneratedMs: 1000 }, project())).toBe(
      'synced',
    )
    expect(
      platformState(
        { exists: true, generated, newestGeneratedMs: 2000 },
        project({ syncedConfigHash: 'before' }),
      ),
    ).toBe('synced')
  })

  it('needs a sync when the configuration changed after the last sync the extension ran', () => {
    expect(
      platformState(
        { exists: true, generated, newestGeneratedMs: 10 },
        project({ syncedConfigHash: 'before' }),
      ),
    ).toBe('changed')
  })

  it('claims nothing when no sync was seen and the files are older than the configuration', () => {
    expect(platformState({ exists: true, generated, newestGeneratedMs: 10 }, project())).toBe(
      'added',
    )
  })

  it('needs a sync when another CLI version generated the files', () => {
    const facts = { exists: true, generated, newestGeneratedMs: 2000 }
    expect(platformState(facts, project({ cliVersion: '0.3.0' }))).toBe('cli-changed')
    expect(platformState(facts, project({ cliVersion: '0.2.0' }))).toBe('synced')
    expect(
      platformState({ ...facts, generated: { files: [] } }, project({ cliVersion: '1.0.0' })),
    ).toBe('synced')
  })
})

describe('listedFiles', () => {
  it('keeps the relative paths of the list and drops anything else', () => {
    expect(
      listedFiles({ files: ['a/b.swift', '../x', '/etc/passwd', 'c/../../d', 3, 'ok.kt'] }),
    ).toEqual(['a/b.swift', 'ok.kt'])
    expect(listedFiles({ files: 'a' })).toEqual([])
    expect(listedFiles(undefined)).toEqual([])
  })
})

describe('parseVersion', () => {
  it('reads the version wear --version prints', () => {
    expect(parseVersion('0.1.0-alpha.1\n')).toBe('0.1.0-alpha.1')
    expect(parseVersion('nothing')).toBeUndefined()
  })
})
