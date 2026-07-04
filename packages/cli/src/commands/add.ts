import * as fs from 'fs'
import * as path from 'path'
import { loadConfig } from '../config'
import { writeFileEnsuring } from '../fsutil'
import { getPlatformDefinition, PlatformContext, PlatformDefinition } from '../platforms'

export const platformDirFor = (projectDir: string, name: string): string =>
  path.join(projectDir, 'platforms', name)

export const platformContext = (
  projectDir: string,
  definition: PlatformDefinition,
): PlatformContext => ({
  projectDir,
  config: loadConfig(projectDir),
  platformDir: platformDirFor(projectDir, definition.name),
})

export interface AddResult {
  platformDir: string
  files: string[]
  notes: string[]
}

/** Generate the platform project under `platforms/<name>`. */
export function addPlatform(projectDir: string, name: string): AddResult {
  const definition = getPlatformDefinition(name)
  const ctx = platformContext(projectDir, definition)

  if (fs.existsSync(ctx.platformDir)) {
    throw new Error(`platforms/${definition.name} already exists. Remove it first to regenerate.`)
  }

  const files: string[] = []
  for (const file of definition.generate(ctx)) {
    const target = path.join(ctx.platformDir, file.path)
    writeFileEnsuring(target, file.content)
    files.push(path.relative(projectDir, target))
  }

  return { platformDir: ctx.platformDir, files, notes: definition.notes ?? [] }
}

/** Platforms already added to the project. */
export function addedPlatforms(projectDir: string): string[] {
  const platformsDir = path.join(projectDir, 'platforms')
  if (!fs.existsSync(platformsDir)) {
    return []
  }
  return fs
    .readdirSync(platformsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
}
