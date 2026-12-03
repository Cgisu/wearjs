import * as fs from 'fs'
import * as path from 'path'

/**
 * An installed package, found the way Node.js looks up a bare name: from a
 * directory upwards, the first `node_modules/<name>/package.json` that exists.
 * Only files are read; `require` is not used, so a package's `exports` map is
 * not involved (the wear.js packages do not export `./package.json`), and no
 * code of the project or of the package runs.
 */
export interface ResolvedPackage {
  /** The package directory, with symbolic links resolved (pnpm and workspace links). */
  dir: string
  /** The parsed `package.json`. */
  manifest: { name?: unknown; version?: unknown; [key: string]: unknown }
}

/**
 * The installed package `name` as seen from `fromDir`, or undefined when no
 * directory on the way up has it or its package.json cannot be read.
 */
export function resolvePackage(name: string, fromDir: string): ResolvedPackage | undefined {
  let dir = path.resolve(fromDir)
  for (;;) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'), 'package.json')
    if (fs.existsSync(candidate)) {
      try {
        const real = fs.realpathSync(candidate)
        const manifest: unknown = JSON.parse(fs.readFileSync(real, 'utf8'))
        if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
          return undefined
        }
        return { dir: path.dirname(real), manifest: manifest as ResolvedPackage['manifest'] }
      } catch {
        return undefined
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/**
 * Whether `fromDir` or a directory above it has a `node_modules` directory;
 * false for an install without one (Plug'n'Play).
 */
export function hasNodeModules(fromDir: string): boolean {
  let dir = path.resolve(fromDir)
  for (;;) {
    if (fs.existsSync(path.join(dir, 'node_modules'))) return true
    const parent = path.dirname(dir)
    if (parent === dir) return false
    dir = parent
  }
}
