import * as fs from 'fs'
import * as path from 'path'

/**
 * The shells' static sources live as real files under `packages/cli/native/`
 * (see its README). This module reads them and applies the two kinds of
 * markup they may carry:
 *
 * - Line directives, removed from the output with their line:
 *   `//#wear if <key> || <key> …`, `//#wear if !<key>`, `//#wear else`,
 *   `//#wear end` (`<!--#wear … -->` in XML). A key names a flag the caller
 *   passes, a capability for the shell sources. Blocks nest.
 * - Named tokens `__WEAR_TOKEN_<NAME>__`, replaced by text the caller
 *   computes: values defined in TypeScript, text generated from tables,
 *   values of the project's configuration.
 *
 * Every directive and every token must be known: an unknown key, an
 * unbalanced block or a token without a value is an error, so no markup can
 * reach a generated file.
 */

/** The folder of the real files; the same path from `src/platforms` and from `dist/platforms`. */
export const NATIVE_DIR = path.join(__dirname, '..', '..', 'native')

export const TOKEN_PATTERN = /__WEAR_TOKEN_([A-Z0-9_]+)__/g

const DIRECTIVE = /^\s*(?:\/\/#wear\s+(.*?)|<!--#wear\s+(.*?)\s*-->)\s*$/

export interface NativeOptions {
  /** Values of the directive keys. A file with directives needs them. */
  flags?: Readonly<Record<string, boolean>>
  /** Text of each token, by name without the `__WEAR_TOKEN_` frame. */
  tokens?: Readonly<Record<string, string>>
}

const cache = new Map<string, string>()

/** The file as stored, without directives or tokens applied. */
export const readNativeFile = (file: string): string => {
  let text = cache.get(file)
  if (text === undefined) {
    // Line ends as a template literal had them, whatever a checkout wrote.
    text = fs.readFileSync(path.join(NATIVE_DIR, file), 'utf8').replace(/\r\n?/g, '\n')
    cache.set(file, text)
  }
  return text
}

/** A binary file (an image) as stored. */
export const readNativeBinary = (file: string): Buffer =>
  fs.readFileSync(path.join(NATIVE_DIR, file))

/** The files under a folder, as paths relative to the folder, sorted, with `/` between the parts. */
export const listNativeFiles = (folder: string): string[] => {
  const root = path.join(NATIVE_DIR, folder)
  const walk = (dir: string): string[] =>
    fs
      .readdirSync(path.join(root, dir), { withFileTypes: true })
      .flatMap(entry =>
        entry.isDirectory()
          ? walk(path.posix.join(dir, entry.name))
          : [path.posix.join(dir, entry.name)],
      )
  return walk('').sort()
}

const evaluate = (
  file: string,
  condition: string,
  flags: Readonly<Record<string, boolean>> | undefined,
): boolean => {
  const value = (key: string): boolean => {
    if (!flags || !(key in flags)) {
      throw new Error(`${file}: directive names "${key}", which has no value`)
    }
    return flags[key]
  }
  const negated = /^!\s*([A-Za-z][A-Za-z0-9]*)$/.exec(condition)
  if (negated) return !value(negated[1])
  const keys = condition.split('||').map(key => key.trim())
  if (keys.some(key => !/^[A-Za-z][A-Za-z0-9]*$/.test(key))) {
    throw new Error(`${file}: directive condition "${condition}" is not a key list`)
  }
  return keys.some(value)
}

/** Apply the line directives: keep the lines whose blocks hold, drop the directive lines. */
export const applyDirectives = (
  file: string,
  text: string,
  flags?: Readonly<Record<string, boolean>>,
): string => {
  const lines = text.split('\n')
  const out: string[] = []
  // One entry per open block: whether its current branch is kept, and whether an else was seen.
  const stack: { keep: boolean; sawElse: boolean }[] = []
  const keeping = (): boolean => stack.every(block => block.keep)
  lines.forEach((line, index) => {
    const match = DIRECTIVE.exec(line)
    if (!match) {
      if (keeping()) out.push(line)
      return
    }
    const directive = (match[1] ?? match[2]).trim()
    const where = `${file}:${index + 1}`
    if (directive.startsWith('if ')) {
      stack.push({ keep: evaluate(where, directive.slice(3).trim(), flags), sawElse: false })
    } else if (directive === 'else') {
      const block = stack[stack.length - 1]
      if (!block || block.sawElse) throw new Error(`${where}: else without an open if`)
      block.keep = !block.keep
      block.sawElse = true
    } else if (directive === 'end') {
      if (!stack.pop()) throw new Error(`${where}: end without an open if`)
    } else {
      throw new Error(`${where}: unknown directive "${directive}"`)
    }
  })
  if (stack.length > 0) throw new Error(`${file}: ${stack.length} directive block(s) not closed`)
  return out.join('\n')
}

/** Replace every token; a token without a value is an error. */
export const applyTokens = (
  file: string,
  text: string,
  tokens: Readonly<Record<string, string>> = {},
): string =>
  text.replace(TOKEN_PATTERN, (_whole, name: string) => {
    const value = tokens[name]
    if (value === undefined) throw new Error(`${file}: token ${name} has no value`)
    return value
  })

/** The file with its directives and tokens applied. */
export const renderNativeFile = (file: string, options: NativeOptions = {}): string =>
  applyTokens(file, applyDirectives(file, readNativeFile(file), options.flags), options.tokens)

/**
 * The plugin packages of this repository (`packages/plugins/`), beside the
 * CLI's package. A project's plugin files are read from the plugins found in
 * the project (plugins/discover.ts); the modules here that load a built-in
 * plugin's file by name, for the specs, read it from its package folder.
 */
export const REPO_PLUGINS_DIR = path.join(__dirname, '..', '..', '..', 'plugins')

/** A file of a built-in plugin package of this repository: `readRepoPluginFile('motion', 'watchos/WearMotion.swift')`. */
export const readRepoPluginFile = (folder: string, file: string): string =>
  fs
    .readFileSync(path.join(REPO_PLUGINS_DIR, folder, 'native', ...file.split('/')), 'utf8')
    .replace(/\r\n?/g, '\n')

/** The same file with its directives and tokens applied. */
export const renderRepoPluginFile = (
  folder: string,
  file: string,
  options: NativeOptions = {},
): string => {
  const name = `${folder}/native/${file}`
  return applyTokens(
    name,
    applyDirectives(name, readRepoPluginFile(folder, file), options.flags),
    options.tokens,
  )
}

/**
 * A Kotlin source whose first line is `package wearjs.shell`, declared for
 * another package when the caller asks for one. The generators always use
 * the stored package; specs pass others.
 */
export const withKotlinPackage = (text: string, packageName: string): string => {
  const newline = text.indexOf('\n')
  const first = text.slice(0, newline)
  if (!first.startsWith('package ')) throw new Error(`not a Kotlin source: ${first}`)
  return `package ${packageName}${text.slice(newline)}`
}
