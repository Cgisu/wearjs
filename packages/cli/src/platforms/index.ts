import type { PlatformDefinition, PlatformName } from './types'
import { watchosPlatform } from './watchos'
import { wearosPlatform } from './wearos'

export * from './types'

const platforms: Partial<Record<PlatformName, PlatformDefinition>> = {
  watchos: watchosPlatform,
  wearos: wearosPlatform,
}

export function getPlatformDefinition(name: string): PlatformDefinition {
  const definition = platforms[name as PlatformName]
  if (!definition) {
    throw new Error(
      `Unknown platform "${name}". Supported platforms: ${Object.keys(platforms).join(', ')}`,
    )
  }
  return definition
}

export const allPlatforms = (): PlatformDefinition[] =>
  Object.values(platforms) as PlatformDefinition[]
