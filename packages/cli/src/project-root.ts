import * as fs from 'fs'

/**
 * The project folder by its real path. A project can be reached through a
 * symbolic link (the temporary folder of macOS is one). The paths of a source
 * map and the paths that read them must start from the same form; the real
 * path is that form.
 * A folder that does not exist keeps the path it was given.
 */
export const realProjectDir = (projectDir: string): string => {
  try {
    return fs.realpathSync(projectDir)
  } catch {
    return projectDir
  }
}
