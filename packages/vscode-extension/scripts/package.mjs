// Package entry, run by `pnpm --filter wearjs-vscode package` after the build:
// stages the built extension with the Marketplace version in its manifest and
// packages it with @vscode/vsce into dist/<name>-<version>.vsix. The logic is
// TypeScript under src/build (so it is tested); it is bundled into the
// package's cache directory and run, as scripts/build.mjs does.
import { build } from 'esbuild'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cacheDir = path.join(packageDir, 'node_modules', '.cache', 'wearjs-vscode')
const compiled = path.join(cacheDir, 'package.mjs')

await build({
  stdin: {
    contents: [
      "export { packageExtension } from './package'",
      "export { checkVsix, publisherNote } from './vsix'",
    ].join('\n'),
    resolveDir: path.join(packageDir, 'src', 'build'),
    loader: 'ts',
  },
  outfile: compiled,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
  tsconfigRaw: { compilerOptions: {} },
})

const { packageExtension, checkVsix, publisherNote } = await import(pathToFileURL(compiled).href)
try {
  const result = await packageExtension({
    packageDir,
    stageDir: path.join(cacheDir, 'package'),
    outDir: path.join(packageDir, 'dist'),
  })
  const zip = fs.readFileSync(result.file)
  const summary = checkVsix(zip)
  console.log(
    `${path.relative(packageDir, result.file)}  ${zip.length} bytes, ${summary.entries.length} entries, version ${summary.version}${summary.preRelease ? ', pre-release' : ''}`,
  )
  const note = publisherNote(result.publisher)
  if (note) console.log(note)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
