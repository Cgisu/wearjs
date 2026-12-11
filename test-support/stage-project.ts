/**
 * A project folder for specs that bundle an app: a copy of a folder of the
 * repository (or files given here) in a temporary folder, with the @wearjs
 * packages it uses staged from their sources, as the conformance set stages
 * its apps (`packages/cli/conformance/inputs.js`). The bundler then needs no
 * build, and the CLI reads the plugins' descriptors as from an install.
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const inputs = require('../packages/cli/conformance/inputs') as {
  ROOT: string
  stagePackage(project: string, name: string): void
}

export const ROOT: string = inputs.ROOT

export interface StageOptions {
  /** A folder of the repository to copy (`examples/workouts`); its README and specs stay behind. */
  source?: string
  /** Files to write, by path relative to the project. */
  files?: Record<string, string>
  /** Packages to stage besides the runtime packages, `@wearjs/testing` and the source's own. */
  packages?: readonly string[]
}

/** A new temporary project; the caller removes it. */
export function stageProject(options: StageOptions = {}): string {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-stage-'))
  const names = new Set(['@wearjs/core', '@wearjs/wearx', '@wearjs/ui', '@wearjs/testing'])
  if (options.source !== undefined) {
    const from = path.join(ROOT, options.source)
    fs.cpSync(from, project, {
      recursive: true,
      filter: source => !/(README\.md|\.spec\.ts|node_modules|__snapshots__)$/.test(source),
    })
    const manifest = path.join(from, 'package.json')
    if (fs.existsSync(manifest)) {
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8')) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
        if (name.startsWith('@wearjs/') && name !== '@wearjs/cli') names.add(name)
      }
    }
  }
  for (const [file, text] of Object.entries(options.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true })
    fs.writeFileSync(path.join(project, file), text)
  }
  for (const name of options.packages ?? []) names.add(name)
  for (const name of names) inputs.stagePackage(project, name)
  return project
}

/**
 * The preview package and the packages it imports, staged from their sources
 * in a new temporary folder; returns the preview's entry file. The dev server
 * bundles the page's client from it (`previewEntry`); the staged copy keeps
 * the imports of `@wearjs/ui`, `@wearjs/wearx` and `@wearjs/core` on their
 * sources instead of the workspace links to built output.
 */
export function stagePreviewEntry(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-preview-'))
  for (const name of ['@wearjs/preview', '@wearjs/ui', '@wearjs/wearx', '@wearjs/core']) {
    inputs.stagePackage(dir, name)
  }
  return path.join(dir, 'node_modules', '@wearjs', 'preview', 'index.ts')
}
