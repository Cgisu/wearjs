// Build entry. The build logic is TypeScript under src/build (so it is tested);
// it is bundled once into the package's own cache directory, where `esbuild`
// resolves from this package's node_modules, and then run.
import { build } from 'esbuild'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cacheDir = path.join(packageDir, 'node_modules', '.cache', 'wearjs-chrome-extension')
const compiled = path.join(cacheDir, 'build.mjs')

await build({
  entryPoints: [path.join(packageDir, 'src', 'build', 'build.ts')],
  outfile: compiled,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['esbuild'],
  logLevel: 'warning',
  tsconfigRaw: { compilerOptions: {} },
})

const { buildExtension } = await import(pathToFileURL(compiled).href)
try {
  const outDir = path.join(packageDir, 'dist')
  const result = await buildExtension({ packageDir, outDir })
  for (const file of [...result.files, path.basename(result.zipPath)]) {
    const size = fs.statSync(path.join(outDir, file)).size
    console.log(`${file.padEnd(28)} ${size} bytes`)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
