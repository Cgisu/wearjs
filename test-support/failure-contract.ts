/**
 * The failure contract between a plugin's failure table and its native
 * sources, its JavaScript and its development fallback. Each plugin's
 * `failures.spec.ts` and the runtime's own spec run these checks; they
 * return the problems found, so a spec asserts an empty list and a failure
 * lists every problem at once.
 */
import * as fs from 'fs'
import * as path from 'path'
import {
  BRIDGE_ERROR_CODES,
  resetBridge,
  resetPlatform,
  type BridgeErrorCode,
  type FailureTable,
  type WearError,
} from '@wearjs/core'
import { fail, installFakeHost, removeFakeHosts, answer, type HostRequest } from './fake-host'

export type NativeLanguage = 'swift' | 'kotlin'
export type WatchPlatform = 'watchos' | 'wearos'
/** The phone side of a plugin: the iPhone app (`ios`) or the Android phone app (`android`). */
export type PhonePlatform = 'ios' | 'android'
/** Where a native source runs. */
export type NativePlatform = WatchPlatform | PhonePlatform

const NATIVE_PLATFORMS: readonly NativePlatform[] = ['watchos', 'wearos', 'ios', 'android']

/** A failure written in a native source: its code and its message literal. */
export interface NativeSite {
  file: string
  line: number
  /** The code written at the site, or `system` when it is an expression. */
  code: BridgeErrorCode | 'system'
  /** The message with each interpolation shown as `…`, escapes resolved. */
  message: string
}

/** The sites of one source text, and the number of failure constructions in it. */
export interface ExtractedSites {
  sites: NativeSite[]
  /** Occurrences of `.fail(` and `WearFailure(` outside comments and strings. */
  occurrences: number
  /** Occurrences whose arguments are not a code and one message literal. */
  unreadable: { file: string; line: number }[]
}

/** The root of the native sources of the shells. */
export const NATIVE_ROOT = path.join(__dirname, '..', 'packages', 'cli', 'native')

/** The folder of the built-in plugin packages; each has its native sources in `native/`. */
export const PLUGINS_ROOT = path.join(__dirname, '..', 'packages', 'plugins')

/** A table message with each `{name}` placeholder shown as `…`. */
export const normalizeTemplate = (message: string): string =>
  message.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, '…')

const SWIFT_CASES: Record<string, BridgeErrorCode> = Object.fromEntries(
  BRIDGE_ERROR_CODES.map(code => [
    code.toLowerCase().replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    code,
  ]),
)

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  '0': '\0',
  '"': '"',
  "'": "'",
  '\\': '\\',
  $: '$',
}

/** A small reader over Swift or Kotlin text: strings, comments and brackets. */
class Reader {
  constructor(
    readonly text: string,
    readonly language: NativeLanguage,
    public at = 0,
  ) {}

  lineAt(index: number): number {
    let line = 1
    for (let i = 0; i < index && i < this.text.length; i++) if (this.text[i] === '\n') line++
    return line
  }

  startsWith(token: string): boolean {
    return this.text.startsWith(token, this.at)
  }

  /** Skips a comment at the position; false when there is none. */
  skipComment(): boolean {
    if (this.startsWith('//')) {
      const end = this.text.indexOf('\n', this.at)
      this.at = end < 0 ? this.text.length : end
      return true
    }
    if (this.startsWith('/*')) {
      let depth = 0
      while (this.at < this.text.length) {
        if (this.startsWith('/*')) {
          depth++
          this.at += 2
        } else if (this.startsWith('*/')) {
          depth--
          this.at += 2
          if (depth === 0) break
        } else this.at++
      }
      return true
    }
    return false
  }

  skipSpace(): void {
    for (;;) {
      while (this.at < this.text.length && /\s/.test(this.text[this.at])) this.at++
      if (!this.skipComment()) return
    }
  }

  /**
   * Reads a string literal at the position (a `"`), returning its text with
   * interpolations as `…`, or undefined for a multi-line literal (`"""`),
   * which is skipped.
   */
  readString(): string | undefined {
    if (this.startsWith('"""')) {
      const end = this.text.indexOf('"""', this.at + 3)
      this.at = end < 0 ? this.text.length : end + 3
      return undefined
    }
    this.at++
    let out = ''
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (char === '"') {
        this.at++
        return out
      }
      if (char === '\\') {
        const next = this.text[this.at + 1]
        if (this.language === 'swift' && next === '(') {
          this.at += 2
          this.skipBalanced(')')
          out += '…'
          continue
        }
        if (next === 'u') {
          const braced = /^\\u\{([0-9A-Fa-f]+)\}/.exec(this.text.slice(this.at))
          const plain = /^\\u([0-9A-Fa-f]{4})/.exec(this.text.slice(this.at))
          const match = braced ?? plain
          if (match) {
            out += String.fromCodePoint(parseInt(match[1], 16))
            this.at += match[0].length
            continue
          }
        }
        out += ESCAPES[next] ?? next
        this.at += 2
        continue
      }
      if (this.language === 'kotlin' && char === '$') {
        if (this.text[this.at + 1] === '{') {
          this.at += 2
          this.skipBalanced('}')
          out += '…'
          continue
        }
        const name = /^\$[A-Za-z_][A-Za-z0-9_]*/.exec(this.text.slice(this.at))
        if (name) {
          this.at += name[0].length
          out += '…'
          continue
        }
      }
      out += char
      this.at++
    }
    return out
  }

  /** Skips a character literal of Kotlin (`'x'`, `'\n'`). */
  skipChar(): void {
    const match = /^'(\\.|[^'\\])+'/.exec(this.text.slice(this.at))
    this.at += match ? match[0].length : 1
  }

  /** Skips to the bracket that closes one already opened, past strings and comments. */
  skipBalanced(close: string): void {
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
    const stack = [close]
    while (this.at < this.text.length && stack.length > 0) {
      if (this.skipComment()) continue
      const char = this.text[this.at]
      if (char === '"') {
        this.readString()
        continue
      }
      if (char === "'" && this.language === 'kotlin') {
        this.skipChar()
        continue
      }
      if (pairs[char]) stack.push(pairs[char])
      else if (char === stack[stack.length - 1]) stack.pop()
      this.at++
    }
  }

  /** Reads one argument up to a top-level `,` or the closing `)`; returns its text. */
  readArgument(): string {
    const start = this.at
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
    const stack: string[] = []
    while (this.at < this.text.length) {
      if (this.skipComment()) continue
      const char = this.text[this.at]
      if (char === '"') {
        this.readString()
        continue
      }
      if (char === "'" && this.language === 'kotlin') {
        this.skipChar()
        continue
      }
      if (stack.length === 0 && (char === ',' || char === ')')) break
      if (pairs[char]) stack.push(pairs[char])
      else if (char === stack[stack.length - 1]) stack.pop()
      this.at++
    }
    return this.text.slice(start, this.at).trim()
  }
}

const codeOf = (argument: string, language: NativeLanguage): BridgeErrorCode | 'system' => {
  if (language === 'swift') {
    const match = /^(?:WearErrorCode)?\.([a-z][A-Za-z]*)$/.exec(argument)
    return match && SWIFT_CASES[match[1]] ? SWIFT_CASES[match[1]] : 'system'
  }
  const match = /^WearErrorCode\.([A-Z_]+)$/.exec(argument)
  return match && (BRIDGE_ERROR_CODES as readonly string[]).includes(match[1])
    ? (match[1] as BridgeErrorCode)
    : 'system'
}

/**
 * The failure sites of one Swift or Kotlin source: every `.fail(<code>,
 * "<literal>")` and `WearFailure(<code>, "<literal>")` outside comments and
 * strings. A code written as a case (`.unavailable`,
 * `WearErrorCode.UNAVAILABLE`) is that code; any other expression
 * (`WearErrorCode.of(error)`, `wearErrorCodeOf(error)`) is `system`. A
 * construction whose message is not one literal is counted and listed as
 * unreadable instead of skipped.
 */
export function extractSites(text: string, language: NativeLanguage, file = ''): ExtractedSites {
  const reader = new Reader(text, language)
  const result: ExtractedSites = { sites: [], occurrences: 0, unreadable: [] }
  while (reader.at < text.length) {
    if (reader.skipComment()) continue
    const char = text[reader.at]
    if (char === '"') {
      reader.readString()
      continue
    }
    if (char === "'" && language === 'kotlin') {
      reader.skipChar()
      continue
    }
    const token = reader.startsWith('.fail(')
      ? '.fail('
      : reader.startsWith('WearFailure(') && !/[A-Za-z0-9_]/.test(text[reader.at - 1] ?? '')
        ? 'WearFailure('
        : undefined
    if (!token) {
      reader.at++
      continue
    }
    const start = reader.at
    reader.at += token.length
    reader.skipSpace()
    const codeArgument = reader.readArgument()
    // A call without arguments (`self.fail()` of another type) builds no failure.
    if (codeArgument === '' && text[reader.at] === ')') {
      reader.at = start + token.length
      continue
    }
    result.occurrences++
    let message: string | undefined
    if (text[reader.at] === ',') {
      reader.at++
      reader.skipSpace()
      if (text[reader.at] === '"' && !reader.startsWith('"""')) {
        const literal = reader.readString()
        reader.skipSpace()
        if (text[reader.at] === ')') message = literal
      }
    }
    const line = reader.lineAt(start)
    if (message === undefined) result.unreadable.push({ file, line })
    else result.sites.push({ file, line, code: codeOf(codeArgument, language), message })
    reader.at = start + token.length
  }
  return result
}

const TEST_DIRECTORY = /^(UnitTests|UITests|test|tests|androidTest)$/

/** The Swift and Kotlin files under `dir`, test directories left out, sorted. */
export function nativeFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap(entry => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return TEST_DIRECTORY.test(entry.name) ? [] : nativeFiles(full)
      return /\.(swift|kt)$/.test(entry.name) ? [full] : []
    })
}

/** A source the contract reads, with the platform it belongs to. */
export interface ContractSource {
  platform: NativePlatform
  file: string
  /**
   * `plugin`: a file of the plugin itself, every site in it must be in the
   * table. `shared`: a runtime file several tables share; a site belongs to
   * the table when the table's `owns` accepts its message.
   */
  scope: 'plugin' | 'shared'
}

/**
 * The runtime files of the shells: the sources the runtime and the built-in
 * plugins share. The app-owned scaffold (`Native/`, `app/`), the companion
 * and phone apps, and the type definitions of the bridge are left out.
 */
export function runtimeSources(root = NATIVE_ROOT): ContractSource[] {
  const keep = (file: string) => !/^WearBridgeTypes\.(swift|kt)$/.test(path.basename(file))
  return [
    ...nativeFiles(path.join(root, 'watchos', 'Sources'))
      .filter(keep)
      .map(file => ({ platform: 'watchos' as const, file, scope: 'shared' as const })),
    ...['main', 'debug', 'release'].flatMap(dir =>
      nativeFiles(path.join(root, 'wearos', dir))
        .filter(keep)
        .map(file => ({ platform: 'wearos' as const, file, scope: 'shared' as const })),
    ),
  ]
}

/**
 * The sources of plugin `dir` (`packages/plugins/<dir>/native`): the watch
 * handlers (`native/watchos`, `native/wearos`) and the phone side when the
 * plugin has one (`native/ios`, `native/android`); and the runtime files,
 * which hold the handlers of the plugins built into the runtime.
 */
export function pluginSources(
  dir: string,
  root = NATIVE_ROOT,
  plugins = PLUGINS_ROOT,
): ContractSource[] {
  const own = NATIVE_PLATFORMS.flatMap(platform =>
    nativeFiles(path.join(plugins, dir, 'native', platform)).map(file => ({
      platform,
      file,
      scope: 'plugin' as const,
    })),
  )
  return [...own, ...runtimeSources(root)]
}

/** Options of {@link checkNativeSites}. */
export interface NativeCheckOptions {
  /**
   * Whether a site of a shared file belongs to the table, by its message.
   * Defaults to a message that starts with `<plugin>.`.
   */
  owns?(message: string): boolean
  /** Reads a source; the file system by default. */
  read?(file: string): string
}

/** The problems with the table's messages themselves: two entries that read the same. */
export function checkTable(table: FailureTable<string>): string[] {
  const problems: string[] = []
  const seen = new Map<string, string>()
  for (const [id, spec] of Object.entries(table.specs)) {
    const shown = normalizeTemplate(spec.message)
    const other = seen.get(shown)
    if (other) problems.push(`${table.plugin}: entries ${other} and ${id} read the same: ${shown}`)
    seen.set(shown, id)
    if (spec.sites.length === 0) problems.push(`${table.plugin}.${id} names no site`)
    if (!(BRIDGE_ERROR_CODES as readonly string[]).includes(spec.code)) {
      problems.push(`${table.plugin}.${id} has the code ${spec.code}, not a bridge code`)
    }
  }
  return problems
}

/**
 * The structural contract (one problem per line): every native site of the
 * table matches exactly one entry that names its platform, with the same
 * code unless the site's code is `system`; every entry that names a
 * platform has a site there; every failure construction in a file is a
 * readable site.
 */
export function checkNativeSites(
  table: FailureTable<string>,
  sources: readonly ContractSource[],
  options: NativeCheckOptions = {},
): string[] {
  const owns = options.owns ?? ((message: string) => message.startsWith(`${table.plugin}.`))
  const read = options.read ?? ((file: string) => fs.readFileSync(file, 'utf8'))
  const problems: string[] = []
  const byMessage = new Map<string, string[]>()
  for (const [id, spec] of Object.entries(table.specs)) {
    const shown = normalizeTemplate(spec.message)
    byMessage.set(shown, [...(byMessage.get(shown) ?? []), id])
  }
  const found = new Set<string>()
  for (const source of sources) {
    const language: NativeLanguage = source.file.endsWith('.swift') ? 'swift' : 'kotlin'
    const name = source.file.startsWith(NATIVE_ROOT + path.sep)
      ? path.relative(NATIVE_ROOT, source.file)
      : source.file.startsWith(PLUGINS_ROOT + path.sep)
        ? path.relative(PLUGINS_ROOT, source.file)
        : source.file
    const extracted = extractSites(read(source.file), language, name)
    for (const site of extracted.unreadable) {
      problems.push(`${site.file}:${site.line}: a failure without a code and one message literal`)
    }
    for (const site of extracted.sites) {
      if (source.scope === 'shared' && !owns(site.message)) continue
      const ids = (byMessage.get(site.message) ?? []).filter(id =>
        table.specs[id].sites.includes(source.platform),
      )
      if (ids.length !== 1) {
        problems.push(
          `${site.file}:${site.line}: "${site.message}" matches ${ids.length} entries of ${table.plugin} for ${source.platform}`,
        )
        continue
      }
      found.add(`${source.platform}:${ids[0]}`)
      const expected = table.specs[ids[0]].code
      if (site.code !== 'system' && site.code !== expected) {
        problems.push(
          `${site.file}:${site.line}: "${site.message}" has ${site.code}; ${table.plugin}.${ids[0]} says ${expected}`,
        )
      }
    }
  }
  for (const [id, spec] of Object.entries(table.specs)) {
    for (const platform of NATIVE_PLATFORMS) {
      if (spec.sites.includes(platform) && !found.has(`${platform}:${id}`)) {
        problems.push(
          `${table.plugin}.${id} names ${platform} and has no site there: ${spec.message}`,
        )
      }
    }
  }
  return problems
}

/**
 * The JavaScript contract: the plugin's sources (specs left out) build no
 * `WearError` themselves and call no `pluginError`, so every failure they
 * raise comes from the table or from `invalidArgument`.
 */
export function checkJavaScript(srcDir: string): string[] {
  const problems: string[] = []
  for (const file of fs.readdirSync(srcDir).sort()) {
    if (!/\.ts$/.test(file) || /\.spec\.ts$|\.type-test\.ts$/.test(file)) continue
    const text = fs.readFileSync(path.join(srcDir, file), 'utf8')
    text.split('\n').forEach((line, index) => {
      if (/new WearError\(|\bpluginError\b/.test(line)) {
        problems.push(`${file}:${index + 1}: ${line.trim()}`)
      }
    })
  }
  return problems
}

/** A failure the development fallback can be made to raise, and the same call on a watch. */
export interface FailureScenario {
  /** The table entry. */
  id: string
  /** The parameters of the entry's message. */
  params?: Readonly<Record<string, string | number>>
  /** Makes the development fallback raise the failure. */
  dev(): Promise<unknown>
  /** Calls the same method on the bridge implementation. */
  bridge(): Promise<unknown>
  /**
   * Answers for other requests the bridge implementation makes first, by
   * method; every other request is answered with the failure.
   */
  results?: Readonly<Record<string, unknown>>
}

const caught = async (run: () => Promise<unknown>): Promise<WearError | undefined> => {
  try {
    await run()
  } catch (error) {
    return error as WearError
  }
  return undefined
}

const view = (error: WearError | undefined) =>
  error && { code: error.code, message: error.message, plugin: error.plugin, method: error.method }

/**
 * The behavioural contract: for every entry raised by the development
 * fallback and on a watch, the scenario makes the fallback raise it, then
 * the bridge implementation receives the entry's code and message from a
 * host on each watch platform the entry names; the two errors agree in
 * code, message, plugin and method. Entries raised on a watch and not by
 * the fallback must be listed in `notSimulated`.
 */
export async function checkBehaviour(
  table: FailureTable<string>,
  scenarios: readonly FailureScenario[],
  notSimulated: readonly string[],
): Promise<string[]> {
  const problems: string[] = []
  const watch = (id: string) =>
    table.specs[id].sites.filter(
      (site): site is WatchPlatform => site === 'watchos' || site === 'wearos',
    )
  const simulated = Object.keys(table.specs).filter(
    id => table.specs[id].sites.includes('dev') && watch(id).length > 0,
  )
  const unsimulated = Object.keys(table.specs).filter(
    id => !table.specs[id].sites.includes('dev') && watch(id).length > 0,
  )
  const listed = [...notSimulated].sort()
  if (JSON.stringify(listed) !== JSON.stringify([...unsimulated].sort())) {
    problems.push(
      `${table.plugin}: not simulated is [${listed.join(', ')}]; the table says [${unsimulated.sort().join(', ')}]`,
    )
  }
  for (const id of simulated) {
    if (!scenarios.some(scenario => scenario.id === id)) {
      problems.push(
        `${table.plugin}.${id} is raised by the development fallback and has no scenario`,
      )
    }
  }
  for (const scenario of scenarios) {
    if (!(scenario.id in table.specs)) {
      problems.push(`${table.plugin} has no entry ${scenario.id}`)
      continue
    }
    const expected = table.error(scenario.id, scenario.params)
    const dev = await caught(scenario.dev)
    if (JSON.stringify(view(dev)) !== JSON.stringify(view(expected))) {
      problems.push(
        `${table.plugin}.${scenario.id}: the development fallback raised ${JSON.stringify(view(dev))}, not ${JSON.stringify(view(expected))}`,
      )
      continue
    }
    for (const platform of watch(scenario.id)) {
      resetBridge()
      removeFakeHosts()
      installFakeHost(platform, (request: HostRequest) => {
        const results = scenario.results ?? {}
        setTimeout(() => {
          if (request.method in results) answer(request.callbackId, results[request.method])
          else fail(request.callbackId, expected.code, expected.message)
        })
      })
      const onWatch = await caught(scenario.bridge)
      resetBridge()
      removeFakeHosts()
      resetPlatform()
      if (JSON.stringify(view(onWatch)) !== JSON.stringify(view(dev))) {
        problems.push(
          `${table.plugin}.${scenario.id} on ${platform}: ${JSON.stringify(view(onWatch))} differs from the development fallback's ${JSON.stringify(view(dev))}`,
        )
      }
    }
  }
  return problems
}
