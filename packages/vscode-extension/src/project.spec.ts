import { findProject, nearestProject, projectOfConfigFile } from './project'

const folders = [
  { name: 'a', fsPath: '/ws/a' },
  { name: 'b', fsPath: '/ws/b' },
]
const configs =
  (...dirs: string[]) =>
  (dir: string): boolean =>
    dirs.includes(dir)
const none = async (): Promise<string | undefined> => undefined

describe('findProject', () => {
  it('uses the folder that contains the active file', async () => {
    const project = await findProject(folders, '/ws/b/app/app.js', configs('/ws/a', '/ws/b'), none)
    expect(project).toMatchObject({ dir: '/ws/b', name: 'b', folder: folders[1] })
  })

  it('uses the nearest config above the active file, inside a subfolder', async () => {
    const project = await findProject(
      folders,
      '/ws/a/watch/app/app.js',
      configs('/ws/a/watch'),
      none,
    )
    expect(project?.dir).toBe('/ws/a/watch')
    expect(project?.folder).toBe(folders[0])
  })

  it('falls back to the first folder with a config when the active file is elsewhere', async () => {
    const project = await findProject(folders, '/other/file.ts', configs('/ws/b'), none)
    expect(project?.dir).toBe('/ws/b')
    expect((await findProject(folders, undefined, configs('/ws/a', '/ws/b'), none))?.dir).toBe(
      '/ws/a',
    )
  })

  it('falls back to the first folder with a config when the active file has no project above it', async () => {
    expect((await findProject(folders, '/ws/a/docs/x.md', configs('/ws/b'), none))?.dir).toBe(
      '/ws/b',
    )
  })

  it('searches the workspace for a config in a subfolder', async () => {
    const project = await findProject(
      folders,
      undefined,
      configs(),
      async () => '/ws/b/sub/wear.config.json',
    )
    expect(project).toMatchObject({ dir: '/ws/b/sub', folder: folders[1], name: 'sub' })
  })

  it('finds nothing when there is no config anywhere', async () => {
    expect(await findProject(folders, '/ws/a/x.js', configs(), none)).toBeUndefined()
    expect(await findProject([], undefined, configs(), none)).toBeUndefined()
  })
})

describe('nearestProject', () => {
  it('walks up from a file to the nearest config inside its workspace folder', () => {
    expect(
      nearestProject(folders, '/ws/a/watch/app/x.js', configs('/ws/a/watch', '/ws/a'))?.dir,
    ).toBe('/ws/a/watch')
    expect(nearestProject(folders, '/ws/a/app/x.js', configs('/ws/a'))?.folder).toBe(folders[0])
  })

  it('has no fallback: no config above the file, or a file outside the folders, gives none', () => {
    expect(nearestProject(folders, '/ws/a/app/x.js', configs('/ws/b'))).toBeUndefined()
    expect(nearestProject(folders, '/other/app/x.js', configs('/other'))).toBeUndefined()
  })
})

describe('projectOfConfigFile', () => {
  it('is the directory of a wear.config.json in a workspace folder', () => {
    expect(projectOfConfigFile(folders, '/ws/b/sub/wear.config.json')).toMatchObject({
      dir: '/ws/b/sub',
      folder: folders[1],
    })
    expect(projectOfConfigFile(folders, '/ws/a/wear.config.json')?.dir).toBe('/ws/a')
  })

  it('is none for another file name or a file outside the workspace', () => {
    expect(projectOfConfigFile(folders, '/ws/a/package.json')).toBeUndefined()
    expect(projectOfConfigFile(folders, '/other/wear.config.json')).toBeUndefined()
  })
})
