// Build entry. The build logic is TypeScript under src/build (so it is tested);
// it is bundled once into the package's own cache directory, where `esbuild`
// and `typescript` resolve from node_modules, and then run.
import { build } from 'esbuild'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cacheDir = path.join(packageDir, 'node_modules', '.cache', 'wearjs-vscode')
const compiled = path.join(cacheDir, 'build.mjs')

await build({
  entryPoints: [path.join(packageDir, 'src', 'build', 'build.ts')],
  outfile: compiled,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['esbuild', 'typescript'],
  logLevel: 'warning',
  tsconfigRaw: { compilerOptions: {} },
  // The bundle is ESM and its dependencies are CommonJS.
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
})

const { buildExtension } = await import(pathToFileURL(compiled).href)
try {
  const outDir = path.join(packageDir, 'dist')
  const result = await buildExtension({ packageDir, outDir })
  for (const file of result.files) {
    console.log(`${file.padEnd(34)} ${fs.statSync(path.join(outDir, file)).size} bytes`)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
