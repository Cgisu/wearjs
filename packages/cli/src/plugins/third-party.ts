import * as path from 'path'
import { BUILTIN_CAPABILITIES } from './builtin'
import { SHELL_ARTIFACTS, SHELL_DESCRIPTOR } from './builtin/shell'
import { readPluginFile, type ResolvedPlugin } from './resolved'

/**
 * The rules for a plugin package outside the built-in table, beyond the
 * format of its descriptor (validate.ts). They keep such a plugin from
 * colliding with the shell or another plugin, and keep what it adds to a
 * project listable for review; they are collision guards, not a sandbox:
 * the plugin's native code runs in the app's process.
 */

/** A declaration found with a line pattern: a keyword at the start of a line, after modifiers. */
const DECLARATION =
  /^(?:(?:public|internal|private|fileprivate|open|final|data|sealed|abstract|inline|value|indirect|static)\s+)*(?:class|struct|enum|protocol|object|interface|typealias|func|fun|val|var|actor|extension)\s+`?([A-Za-z_][A-Za-z0-9_]*)/gm

/** The shell's markup, which only the built-in plugins' files may carry. */
const MARKUP = /^\s*(\/\/#wear\s|<!--#wear\s)|__WEAR_TOKEN_/m

/** A Kotlin package declaration on a line of its own. */
const PACKAGE_LINE = /^package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*$/m

/** A Kotlin package of at least two parts. */
const KOTLIN_PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/

/** A version that names one release: no range, no `+`, no `latest`. */
const EXACT_VERSION = /^[0-9][A-Za-z0-9._-]*$/

/** `group:artifact` of a Gradle notation. */
export const artifactOf = (notation: string): string => notation.split(':').slice(0, 2).join(':')

/** The Kotlin package of a source, or undefined when it declares none. */
export const kotlinPackageOf = (text: string): string | undefined => PACKAGE_LINE.exec(text)?.[1]

/** The Kotlin packages a plugin's sources and tests declare. */
export const kotlinPackages = (plugin: ResolvedPlugin): string[] => [
  ...new Set(
    [...plugin.descriptor.wearos.sources, ...(plugin.descriptor.wearos.tests ?? [])]
      .filter(file => file.from.endsWith('.kt'))
      .map(file => kotlinPackageOf(readPluginFile(plugin, file.from)) ?? ''),
  ),
]

/**
 * The problems of one plugin outside the built-in table. `taken` holds the
 * `group:artifact` of the dependencies of the built-in plugins the project
 * has; the shell's own are added here.
 */
export function thirdPartyProblems(plugin: ResolvedPlugin, taken: ReadonlySet<string>): string[] {
  const problems: string[] = []
  const { descriptor } = plugin
  const { watchos, wearos } = descriptor
  if (descriptor.capabilities.length !== 1 || descriptor.capabilities[0].key !== plugin.package) {
    problems.push(
      `capabilities: a plugin outside the built-in table has one capability, whose key is its package name "${plugin.package}"`,
    )
  }
  // Its key shares the record of the built-in capabilities.
  if (BUILTIN_CAPABILITIES.some(capability => capability.key === plugin.package)) {
    problems.push(
      `capabilities: "${plugin.package}" is the key of a built-in capability, which a package of that name cannot have`,
    )
  }
  if (/^Wear/.test(watchos.plugin)) {
    problems.push(
      `watchos.plugin: "${watchos.plugin}": names that start with "Wear" are the shell's`,
    )
  }
  const files = [
    ...watchos.sources,
    ...(watchos.testable ?? []),
    ...(watchos.tests ?? []),
    ...wearos.sources,
    ...(wearos.tests ?? []),
  ]
  for (const file of [...watchos.sources, ...(watchos.testable ?? []), ...(watchos.tests ?? [])]) {
    if (!file.from.endsWith('.swift')) {
      problems.push(`${file.from}: a watchOS file is a Swift source`)
    }
  }
  for (const file of [...wearos.sources, ...(wearos.tests ?? [])]) {
    if (!file.from.endsWith('.kt')) problems.push(`${file.from}: a Wear OS file is a Kotlin source`)
  }
  for (const file of files) {
    if (/^Wear/.test(path.posix.basename(file.from))) {
      problems.push(`${file.from}: file names that start with "Wear" are the shell's`)
    }
    const text = readPluginFile(plugin, file.from)
    if (MARKUP.test(text)) {
      problems.push(`${file.from}: holds a line directive or token of the shell's sources`)
    }
    for (const match of text.matchAll(DECLARATION)) {
      if (/^Wear/.test(match[1])) {
        problems.push(
          `${file.from}: declares ${match[1]}; names that start with "Wear" are the shell's`,
        )
      }
    }
  }
  const packages = kotlinPackages(plugin)
  for (const name of packages) {
    if (!KOTLIN_PACKAGE.test(name)) {
      problems.push('wearos: every Kotlin file declares a package of two or more parts')
    } else if (name === 'wearjs' || name.startsWith('wearjs.')) {
      problems.push(`wearos: the package ${name} is the shell's`)
    }
  }
  const inOwnPackage = (name: string): boolean =>
    packages.includes(name.slice(0, name.lastIndexOf('.')))
  if (!inOwnPackage(wearos.plugin)) {
    problems.push(`wearos.plugin: ${wearos.plugin} is not in a package of the plugin's sources`)
  }
  ;(wearos.components ?? []).forEach((component, index) => {
    if (!inOwnPackage(component.name)) {
      problems.push(
        `wearos.components[${index}].name: ${component.name} is not in a package of the plugin's sources`,
      )
    }
    if (component.exported && (component.intentFilters ?? []).length === 0) {
      problems.push(`wearos.components[${index}]: an exported component needs an intent filter`)
    }
  })
  ;(wearos.resources ?? []).forEach((resource, index) => {
    const prefix = wearos.resourcePrefix
    if (prefix === undefined || !path.posix.basename(resource.to).startsWith(prefix)) {
      problems.push(
        `wearos.resources[${index}].to: a resource name starts with the plugin's "resourcePrefix"`,
      )
    }
  })
  ;(wearos.permissions ?? []).forEach((permission, index) => {
    if (SHELL_DESCRIPTOR.wearos.permissions.some(own => own.name === permission.name)) {
      problems.push(`wearos.permissions[${index}]: the shell declares ${permission.name}`)
    }
  })
  const own = new Set<string>([...SHELL_ARTIFACTS, ...taken])
  const boms = (wearos.dependencies ?? []).filter(dependency => dependency.platform === true)
  ;(wearos.dependencies ?? []).forEach((dependency, index) => {
    const version = dependency.notation.split(':')[2]
    const exact =
      version === undefined
        ? dependency.platform !== true && boms.length > 0
        : EXACT_VERSION.test(version) && version !== 'latest'
    if (!exact) {
      problems.push(
        `wearos.dependencies[${index}]: "${dependency.notation}" needs an exact version (a library of a bill of materials of the plugin may leave it out)`,
      )
    }
    if (own.has(artifactOf(dependency.notation))) {
      problems.push(
        `wearos.dependencies[${index}]: the shell or a built-in plugin declares ${artifactOf(dependency.notation)}`,
      )
    }
  })
  return problems
}

/**
 * The problems between the plugins outside the built-in table: a Kotlin
 * package that is another plugin's or lies inside it, and one library at two
 * versions.
 */
export function thirdPartyConflicts(plugins: readonly ResolvedPlugin[]): string[] {
  const problems: string[] = []
  const packages = plugins.map(plugin => ({ plugin, names: kotlinPackages(plugin) }))
  for (const a of packages) {
    for (const b of packages) {
      if (a.plugin === b.plugin) continue
      for (const name of a.names) {
        const clash = b.names.find(other => other === name || other.startsWith(`${name}.`))
        if (clash !== undefined && a.plugin.package < b.plugin.package) {
          problems.push(
            `${a.plugin.package} and ${b.plugin.package} declare the Kotlin packages ${name} and ${clash}, one inside the other`,
          )
        }
      }
    }
  }
  const versions = new Map<string, { plugin: string; notation: string }>()
  for (const plugin of plugins) {
    for (const dependency of plugin.descriptor.wearos.dependencies ?? []) {
      const artifact = artifactOf(dependency.notation)
      const seen = versions.get(artifact)
      if (seen !== undefined && seen.notation !== dependency.notation) {
        problems.push(
          `${seen.plugin} declares ${seen.notation} and ${plugin.package} declares ${dependency.notation}`,
        )
      } else if (seen === undefined) {
        versions.set(artifact, { plugin: plugin.package, notation: dependency.notation })
      }
    }
  }
  return problems
}
