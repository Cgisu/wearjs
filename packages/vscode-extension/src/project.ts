import * as path from 'path'

export const CONFIG_FILE = 'wear.config.json'

export interface FolderLike {
  name: string
  fsPath: string
}

export interface Project<F extends FolderLike = FolderLike> {
  /** The directory that holds `wear.config.json`; commands run here. */
  dir: string
  /** The workspace folder that contains it (the scope of tasks). */
  folder: F
  /** Short name for messages: the directory name. */
  name: string
}

const isInside = (dir: string, folder: string): boolean => {
  const relative = path.relative(folder, dir)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * The project of a file: the nearest directory with a `wear.config.json`,
 * walking up from the file to the workspace folder that contains it. A file
 * outside every workspace folder has none.
 */
export const nearestProject = <F extends FolderLike>(
  folders: readonly F[],
  file: string,
  hasConfig: (dir: string) => boolean,
): Project<F> | undefined => {
  const folder = folders.find(candidate => isInside(file, candidate.fsPath))
  if (!folder) {
    return undefined
  }
  for (let dir = path.dirname(file); isInside(dir, folder.fsPath);) {
    if (hasConfig(dir)) {
      return { dir, folder, name: path.basename(dir) }
    }
    const parent = path.dirname(dir)
    if (parent === dir) {
      break
    }
    dir = parent
  }
  return undefined
}

/** The project whose configuration `configFile` is, when the file is in a workspace folder. */
export const projectOfConfigFile = <F extends FolderLike>(
  folders: readonly F[],
  configFile: string,
): Project<F> | undefined =>
  path.basename(configFile) === CONFIG_FILE
    ? nearestProject(folders, configFile, dir => dir === path.dirname(configFile))
    : undefined

/**
 * Decide which wear.js project a command acts on. The activation event matches
 * `wear.config.json` at any depth, so the project may be a subfolder of a
 * workspace folder.
 *
 * 1. The nearest directory with a `wear.config.json`, walking up from the
 *    active file to the workspace folder that contains it.
 * 2. Otherwise the first workspace folder whose root has one.
 * 3. Otherwise the first config reported by `search` (a workspace-wide find).
 */
export const findProject = async <F extends FolderLike>(
  folders: readonly F[],
  activeFile: string | undefined,
  hasConfig: (dir: string) => boolean,
  search: () => Promise<string | undefined>,
): Promise<Project<F> | undefined> => {
  const make = (dir: string, folder: F): Project<F> => ({
    dir,
    folder,
    name: path.basename(dir),
  })
  const nearest = activeFile ? nearestProject(folders, activeFile, hasConfig) : undefined
  if (nearest) {
    return nearest
  }
  for (const folder of folders) {
    if (hasConfig(folder.fsPath)) {
      return make(folder.fsPath, folder)
    }
  }
  const found = await search()
  if (found) {
    const dir = path.dirname(found)
    const folder = folders.find(candidate => isInside(dir, candidate.fsPath))
    if (folder) {
      return make(dir, folder)
    }
  }
  return undefined
}
