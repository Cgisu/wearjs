import { spawn } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { createRequire } from 'module'
import { PACKAGED_FILES, marketplaceVersion, packagedFiles } from './vsix'

export interface PackageOptions {
  /** The package directory (holds package.json, README.md, LICENSE, dist and media). */
  packageDir: string
  /** Where the packaged copy is staged; emptied first. */
  stageDir: string
  /** Where the `.vsix` is written. */
  outDir: string
  /** The `vsce` command of `@vscode/vsce`; defaults to the one `packageDir` resolves. */
  vsce?: string
}

export interface PackageResult {
  /** The written `.vsix`. */
  file: string
  /** The version in the packaged manifest. */
  version: string
  preRelease: boolean
  publisher: string
  /** The staged files, relative to the package directory. */
  files: string[]
}

interface Manifest {
  name: string
  version: string
  publisher: string
  repository?: { url?: string; directory?: string } | string
}

const listFiles = (dir: string, prefix = ''): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory()
        ? entry.name === 'node_modules'
          ? []
          : listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    )
    .sort()

/**
 * The addresses vsce puts in front of the README's relative links and
 * images. vsce derives them from `repository.url` alone, which would point a
 * link of this package's README at the root of the repository; with
 * `repository.directory` the package's own folder is used. Undefined when the
 * repository is not on GitHub (vsce then refuses relative links by itself).
 */
export const readmeBaseUrls = (
  repository: Manifest['repository'],
): { content: string; images: string } | undefined => {
  const url = typeof repository === 'string' ? repository : repository?.url
  const match = url && /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)
  if (!match) {
    return undefined
  }
  const directory =
    typeof repository === 'object' && repository.directory
      ? `/${repository.directory.replace(/^\/+|\/+$/g, '')}`
      : ''
  return {
    content: `https://github.com/${match[1]}/blob/HEAD${directory}`,
    images: `https://github.com/${match[1]}/raw/HEAD${directory}`,
  }
}

/**
 * Copy the packaged files into `stageDir`, with the Marketplace version in the
 * copy of `package.json`; the tracked manifest is not changed. The package's
 * `.vscodeignore` is copied too, so vsce applies the same exclusions.
 */
export const stagePackage = (
  options: Pick<PackageOptions, 'packageDir' | 'stageDir'>,
): { manifest: Manifest; preRelease: boolean; files: string[] } => {
  const { packageDir, stageDir } = options
  const files = packagedFiles(listFiles(packageDir))
  const missing = PACKAGED_FILES.filter(file => !files.includes(file))
  const extra = files.filter(file => !PACKAGED_FILES.includes(file))
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(', ')} missing. Build the extension first: pnpm --filter wearjs-vscode build`,
    )
  }
  if (extra.length > 0) {
    throw new Error(
      `${extra.join(', ')} would be packaged but are not in the list of packaged files (src/build/vsix.ts).`,
    )
  }
  const tracked = JSON.parse(
    fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'),
  ) as Manifest
  const { version, preRelease } = marketplaceVersion(tracked.version)
  const manifest = { ...tracked, version }

  fs.rmSync(stageDir, { recursive: true, force: true })
  for (const file of files) {
    const target = path.join(stageDir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (file === 'package.json') {
      fs.writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`)
    } else {
      fs.copyFileSync(path.join(packageDir, file), target)
    }
  }
  fs.copyFileSync(path.join(packageDir, '.vscodeignore'), path.join(stageDir, '.vscodeignore'))
  return { manifest, preRelease, files }
}

/** The arguments of `vsce package` for a staged copy. */
export const vsceArguments = (options: {
  file: string
  preRelease: boolean
  repository: Manifest['repository']
}): string[] => {
  const base = readmeBaseUrls(options.repository)
  return [
    'package',
    // vsce detects dependencies through npm or yarn. The extension is
    // bundled, so nothing from node_modules is packaged.
    '--no-dependencies',
    '--out',
    options.file,
    ...(options.preRelease ? ['--pre-release'] : []),
    ...(base ? ['--baseContentUrl', base.content, '--baseImagesUrl', base.images] : []),
  ]
}

const run = (command: string, args: string[], cwd: string): Promise<void> =>
  new Promise((resolve, reject) => {
    // No input: a question from vsce ends the run instead of waiting.
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] })
    const stop = (): void => {
      child.kill('SIGTERM')
    }
    process.once('SIGTERM', stop)
    child.on('error', reject)
    child.on('close', code => {
      process.removeListener('SIGTERM', stop)
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`vsce package ended with ${code}`))
      }
    })
  })

/** The `vsce` command of the `@vscode/vsce` that `packageDir` resolves. */
export const resolveVsce = (packageDir: string): string =>
  path.join(
    path.dirname(
      createRequire(path.join(packageDir, 'package.json')).resolve('@vscode/vsce/package.json'),
    ),
    'vsce',
  )

/**
 * Stage the built extension and package it with the vendor's tool
 * (`@vscode/vsce`, its `package` command) into `outDir/<name>-<version>.vsix`.
 */
export const packageExtension = async (options: PackageOptions): Promise<PackageResult> => {
  const { packageDir, stageDir, outDir } = options
  const { manifest, preRelease, files } = stagePackage({ packageDir, stageDir })
  const vsce = options.vsce ?? resolveVsce(packageDir)
  const file = path.join(outDir, `${manifest.name}-${manifest.version}.vsix`)
  fs.mkdirSync(outDir, { recursive: true })
  fs.rmSync(file, { force: true })
  await run(
    process.execPath,
    [vsce, ...vsceArguments({ file, preRelease, repository: manifest.repository })],
    stageDir,
  )
  return { file, version: manifest.version, preRelease, publisher: manifest.publisher, files }
}
