import * as ts from 'typescript'
import type { WearConfig } from './config'
import { parseSourceMap } from './source-map'
import type { SourceMapIndex } from './source-map'

/**
 * What the watch engines lack, and the build-time check of a bundle against
 * it. QuickJS runs the script on watchOS. On Wear OS the project chooses
 * (`wearos.engine`): QuickJS by default, the same sources and shim as on
 * watchOS, or Rhino 1.7.15.1, which is planned for removal before 1.0.
 *
 * The table holds what was measured, nothing more: the probes of the
 * conformance set (packages/cli/conformance/probes.js) ran in each engine as
 * its shell creates it, and conformance.spec.ts checks every entry against
 * their results (conformance/expected/facts.<engine>.json).
 * `eslint.config.mjs` reads `ENGINE_FACTS` from this file's text to keep the
 * runtime packages off the same names, so the array stays a plain literal.
 */

/** An engine of a watch shell. */
export type EngineName = 'quickjs' | 'rhino'

export interface EngineFact {
  kind: 'global' | 'static' | 'method' | 'regexp-flag' | 'regexp-syntax'
  /** `Proxy`, `Promise.any`, `findLast`, `u`, `named-group` */
  name: string
  /** Engines of the shells that lack it. */
  missing: readonly EngineName[]
}

export const ENGINE_FACTS: readonly EngineFact[] = [
  { kind: 'global', name: 'Proxy', missing: ['rhino'] },
  { kind: 'global', name: 'Reflect', missing: ['rhino'] },
  { kind: 'global', name: 'queueMicrotask', missing: ['quickjs', 'rhino'] },
  { kind: 'global', name: 'structuredClone', missing: ['quickjs', 'rhino'] },
  { kind: 'global', name: 'Intl', missing: ['quickjs', 'rhino'] },
  { kind: 'global', name: 'TextEncoder', missing: ['quickjs', 'rhino'] },
  { kind: 'global', name: 'URL', missing: ['quickjs', 'rhino'] },
  { kind: 'static', name: 'Symbol.asyncIterator', missing: ['rhino'] },
  { kind: 'static', name: 'Promise.any', missing: ['rhino'] },
  { kind: 'method', name: 'findLast', missing: ['rhino'] },
  { kind: 'method', name: 'matchAll', missing: ['rhino'] },
  { kind: 'regexp-flag', name: 'u', missing: ['rhino'] },
  { kind: 'regexp-syntax', name: 'named-group', missing: ['rhino'] },
  { kind: 'regexp-syntax', name: 'lookbehind', missing: ['rhino'] },
]

/** The engine each platform's shell runs the script in when the configuration chooses none. */
export const PLATFORM_ENGINES: Readonly<Record<string, EngineName>> = {
  watchos: 'quickjs',
  wearos: 'quickjs',
}

/** The engine of the Wear OS shell: `wearos.engine`, QuickJS when it is not set. */
export const wearosEngine = (config: Pick<WearConfig, 'wearos'> | undefined): EngineName =>
  config?.wearos?.engine ?? 'quickjs'

/** The engine `platform`'s shell runs the script in, for a project with `config`. */
export const platformEngine = (
  platform: string,
  config?: Pick<WearConfig, 'wearos'>,
): EngineName | undefined =>
  platform === 'wearos' ? wearosEngine(config) : PLATFORM_ENGINES[platform]

/**
 * The form of the script a shell loads. `es5` is esbuild's output lowered to
 * ES5 by the TypeScript compiler, which only Rhino needs; `stage1` is
 * esbuild's output (ES2017) as it is, which QuickJS parses.
 */
export type BundleForm = 'es5' | 'stage1'

/**
 * The form of the script `platform`'s shell loads: the Wear OS shell of a
 * project that chooses Rhino (`wearos.engine`) loads `es5`, every other shell
 * (watchOS, Wear OS with QuickJS) `stage1`.
 */
export const bundleFormOf = (platform: string, config?: Pick<WearConfig, 'wearos'>): BundleForm =>
  platform === 'wearos' && wearosEngine(config) === 'rhino' ? 'es5' : 'stage1'

/** The forms of `platforms`, each once, `es5` first. */
export const bundleFormsFor = (
  platforms: readonly string[],
  config?: Pick<WearConfig, 'wearos'>,
): BundleForm[] => {
  const forms = platforms.map(platform => bundleFormOf(platform, config))
  return (['es5', 'stage1'] as const).filter(form => forms.includes(form))
}

/** The engines of `platforms`, each once; a platform without a known engine adds none. */
export const enginesFor = (
  platforms: readonly string[],
  config?: Pick<WearConfig, 'wearos'>,
): EngineName[] => {
  const engines: EngineName[] = []
  for (const platform of platforms) {
    const engine = platformEngine(platform, config)
    if (engine !== undefined && !engines.includes(engine)) engines.push(engine)
  }
  return engines
}

/**
 * The heap a script may fill, one rule per engine as its shell sets it. QuickJS
 * has a heap of its own, capped at 64 MB (`JS_SetMemoryLimit`, the default of
 * `wear_set_limits` in the shim), on watchOS and on Wear OS. Rhino keeps the
 * script's objects in the app's Java heap, whose maximum the device sets: the
 * script is stopped above three quarters of that maximum (`WearHeapBudget`).
 * An entry over the cap fails with `ENGINE_MEMORY_MESSAGE` and the app goes on.
 */
export const ENGINE_MEMORY: Readonly<Record<EngineName, { readonly rule: string }>> = {
  quickjs: { rule: 'a heap of its own, capped at 64 MB' },
  rhino: { rule: "three quarters of the most the app's Java heap may grow to" },
}

/** The cap of the QuickJS heap, in bytes. */
export const QUICKJS_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024

/** The error of an entry that went over the memory cap, with either engine. */
export const ENGINE_MEMORY_MESSAGE = 'script failed: out of memory or uncatchable error'

/** The name of an engine in a finding, with the platforms that run it by default. */
const ENGINE_LABEL: Record<EngineName, string> = {
  quickjs: 'QuickJS (watchOS)',
  rhino: 'Rhino (Wear OS)',
}

const PLATFORM_LABEL: Record<string, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/**
 * The name of each engine of a project in its findings, with the platforms
 * of `platforms` that run it: `QuickJS (watchOS, Wear OS)` for a project whose
 * Wear OS shell runs QuickJS.
 */
export const engineLabels = (
  platforms: readonly string[],
  config?: Pick<WearConfig, 'wearos'>,
): Partial<Record<EngineName, string>> => {
  const labels: Partial<Record<EngineName, string>> = {}
  for (const engine of enginesFor(platforms, config)) {
    const names = platforms
      .filter(platform => platformEngine(platform, config) === engine)
      .map(platform => PLATFORM_LABEL[platform] ?? platform)
    labels[engine] = `${engine === 'quickjs' ? 'QuickJS' : 'Rhino'} (${names.join(', ')})`
  }
  return labels
}

const SYNTAX_LABEL: Record<string, string> = {
  'named-group': 'named groups',
  lookbehind: 'lookbehind',
}

/** One finding of the check, at a place in the developer's source when the maps tell it. */
export interface EngineFinding {
  /** `error`: the engine refuses the whole script when it parses it. `warning`: fails when it runs. */
  level: 'error' | 'warning'
  message: string
  /** Relative to the project directory, with `/` separators. Absent when no file is known. */
  file?: string
  /** 1-based line. */
  line?: number
  /** 1-based column. */
  column?: number
  /** Characters the finding covers on that line. */
  length?: number
}

/** The regular-expression syntax of `pattern` that the facts name (`named-group`, `lookbehind`). */
export function regexpSyntaxOf(pattern: string): string[] {
  const found = new Set<string>()
  let inClass = false
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === '\\') {
      i++
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      continue
    }
    if (char === '[') {
      inClass = true
      continue
    }
    if (pattern.startsWith('(?<', i)) {
      const next = pattern[i + 3]
      found.add(next === '=' || next === '!' ? 'lookbehind' : 'named-group')
    }
  }
  return [...found]
}

/** The maps of a development bundle; see `buildDeviceBundleDetailed`. */
export interface EngineCheckMaps {
  /** esbuild's map: the esbuild output to the developer's source files. */
  bundle: string
  /** The TypeScript lowering's map: the lowered text to the esbuild output. Absent for the `stage1` form. */
  lowering?: string
}

export interface EngineCheckOptions {
  /** The engines to check for: those of the platforms the project has added. */
  engines: readonly EngineName[]
  /** The name of each engine in the messages (`engineLabels`); `QuickJS (watchOS)` and `Rhino (Wear OS)` otherwise. */
  labels?: Partial<Record<EngineName, string>>
  /** With the maps of a development bundle, findings point into the developer's files. */
  maps?: EngineCheckMaps
}

const MODULE_COMMENT = /^\s*\/\/ (\S+\.(?:[cm]?[jt]sx?|json))\s*$/

/**
 * Reports what `code`, the lowered device bundle, uses that an engine of
 * `engines` lacks: a regular-expression literal with a flag or syntax the
 * engine cannot parse (an error, since the engine refuses the whole script),
 * a `new RegExp` with such a pattern, a missing global or static that no
 * `typeof` test guards, and a call of a missing prototype method (warnings,
 * since they fail when they run).
 */
export function checkEngineSupport(code: string, options: EngineCheckOptions): EngineFinding[] {
  const engines = options.engines
  const facts = ENGINE_FACTS.filter(fact => fact.missing.some(engine => engines.includes(engine)))
  if (facts.length === 0) return []
  const lacking = (fact: EngineFact): string =>
    fact.missing
      .filter(engine => engines.includes(engine))
      .map(engine => options.labels?.[engine] ?? ENGINE_LABEL[engine])
      .join(' and ')
  const names = (kind: EngineFact['kind']): Map<string, EngineFact> =>
    new Map(facts.filter(fact => fact.kind === kind).map(fact => [fact.name, fact]))
  const globals = names('global')
  const statics = names('static')
  const methods = names('method')
  const flags = names('regexp-flag')
  const syntax = names('regexp-syntax')

  const source = ts.createSourceFile('app.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const declared = declaredNames(source)
  const locate = locator(code, source, options.maps)
  const findings: EngineFinding[] = []
  const add = (level: EngineFinding['level'], message: string, node: ts.Node): void => {
    findings.push({ level, ...locate(node, message) })
  }

  /** The facts a pattern and its flags run into. */
  const regexpFacts = (pattern: string, flagText: string): EngineFact[] => [
    ...[...flagText].flatMap(flag => (flags.has(flag) ? [flags.get(flag) as EngineFact] : [])),
    ...regexpSyntaxOf(pattern).flatMap(name =>
      syntax.has(name) ? [syntax.get(name) as EngineFact] : [],
    ),
  ]
  const describeRegexp = (fact: EngineFact): string =>
    fact.kind === 'regexp-flag' ? `the "${fact.name}" flag` : (SYNTAX_LABEL[fact.name] ?? fact.name)

  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = (node as ts.RegularExpressionLiteral).text
      const end = text.lastIndexOf('/')
      for (const fact of regexpFacts(text.slice(1, end), text.slice(end + 1))) {
        add(
          'error',
          `${lacking(fact)} cannot parse the regular expression ${text}: it uses ${describeRegexp(fact)}. The engine refuses the whole script.`,
          node,
        )
      }
    } else if (
      (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'RegExp' &&
      !declared.has('RegExp')
    ) {
      const [pattern, flagArg] = node.arguments ?? []
      const literal = (arg: ts.Expression | undefined): string | undefined =>
        arg !== undefined && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
          ? arg.text
          : undefined
      const patternText = literal(pattern)
      const flagText = literal(flagArg) ?? ''
      for (const fact of regexpFacts(patternText ?? '', flagText)) {
        add(
          'warning',
          `${lacking(fact)} does not support ${describeRegexp(fact)} in regular expressions, so this RegExp throws when it is created there.`,
          node,
        )
      }
    } else if (ts.isIdentifier(node) && globals.has(node.text) && !declared.has(node.text)) {
      if (isReference(node) && !isGuarded(node, test => mentionsTypeof(test, node.text))) {
        add(
          'warning',
          `${lacking(globals.get(node.text) as EngineFact)} has no ${node.text}; this fails when it runs there. Guard it with a typeof test or leave it out.`,
          node,
        )
      }
    } else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      !declared.has(node.expression.text) &&
      statics.has(`${node.expression.text}.${node.name.text}`)
    ) {
      const name = `${node.expression.text}.${node.name.text}`
      const global = node.expression.text
      const probe =
        ts.isTypeOfExpression(node.parent) ||
        isInTest(node) ||
        isGuarded(node, test => mentionsTypeof(test, global) || mentionsAccess(test, name))
      if (!probe) {
        add(
          'warning',
          `${lacking(statics.get(name) as EngineFact)} has no ${name}; this fails when it runs there.`,
          node,
        )
      }
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      methods.has(node.expression.name.text)
    ) {
      const name = node.expression.name.text
      add(
        'warning',
        `${lacking(methods.get(name) as EngineFact)} has no built-in ${name} method; this call fails when it runs there. If this is a method of your own, ignore it.`,
        node.expression.name,
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

/** Every name the bundle declares: variables, functions, classes, parameters, catch bindings. */
export function declaredNames(source: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const bind = (name: ts.BindingName | undefined): void => {
    if (name === undefined) return
    if (ts.isIdentifier(name)) {
      names.add(name.text)
      return
    }
    for (const element of name.elements) {
      if (!ts.isOmittedExpression(element)) bind(element.name)
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) bind(node.name)
    else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node) ||
        ts.isClassExpression(node)) &&
      node.name !== undefined
    ) {
      names.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return names
}

/** Whether an identifier is read as a variable: not a property name, a key, a label or a `typeof` operand. */
function isReference(node: ts.Identifier): boolean {
  const parent = node.parent
  if (ts.isTypeOfExpression(parent)) return false
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isPropertyDeclaration(parent)) &&
    parent.name === node
  ) {
    return false
  }
  if (
    ts.isLabeledStatement(parent) ||
    ts.isBreakStatement(parent) ||
    ts.isContinueStatement(parent)
  ) {
    return false
  }
  return true
}

/**
 * Whether `node` sits in a branch that a test guards: the branches of an `if`
 * or a conditional, or the right side of `&&` or `||`, whose test satisfies
 * `guards`.
 */
function isGuarded(node: ts.Node, guards: (test: ts.Node) => boolean): boolean {
  let child: ts.Node = node
  for (let parent = node.parent; parent !== undefined; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent) && child !== parent.expression && guards(parent.expression)) {
      return true
    }
    if (
      ts.isConditionalExpression(parent) &&
      child !== parent.condition &&
      guards(parent.condition)
    ) {
      return true
    }
    if (
      ts.isBinaryExpression(parent) &&
      child === parent.right &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      guards(parent.left)
    ) {
      return true
    }
  }
  return false
}

/** Whether `node` is part of the test of an `if`, a conditional, or the left side of `&&` / `||`. */
function isInTest(node: ts.Node): boolean {
  let child: ts.Node = node
  for (let parent = node.parent; parent !== undefined; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent)) return child === parent.expression
    if (ts.isConditionalExpression(parent) && child === parent.condition) return true
    if (
      ts.isBinaryExpression(parent) &&
      child === parent.left &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    ) {
      return true
    }
    if (ts.isBlock(parent) || ts.isSourceFile(parent) || ts.isFunctionLike(parent)) return false
  }
  return false
}

/** Whether `test` contains `typeof <name>`. */
function mentionsTypeof(test: ts.Node, name: string): boolean {
  if (ts.isTypeOfExpression(test)) {
    const operand = test.expression
    if (ts.isIdentifier(operand) && operand.text === name) return true
  }
  return ts.forEachChild(test, child => mentionsTypeof(child, name) || undefined) === true
}

/** Whether `test` contains the property access `name` (`Promise.any`). */
function mentionsAccess(test: ts.Node, name: string): boolean {
  if (
    ts.isPropertyAccessExpression(test) &&
    ts.isIdentifier(test.expression) &&
    `${test.expression.text}.${test.name.text}` === name
  ) {
    return true
  }
  return ts.forEachChild(test, child => mentionsAccess(child, name) || undefined) === true
}

/**
 * Places a finding: through the two maps of a development bundle into the
 * developer's file, else at the line of the lowered bundle, with the module
 * that esbuild's comment names nearest above it.
 */
function locator(
  code: string,
  source: ts.SourceFile,
  maps: EngineCheckMaps | undefined,
): (node: ts.Node, message: string) => Omit<EngineFinding, 'level'> {
  type Indexes = { lowering: SourceMapIndex | undefined; bundle: SourceMapIndex }
  let parsed: Indexes | null | undefined
  const indexes = (): Indexes | null => {
    if (parsed === undefined) {
      const lowering = maps?.lowering === undefined ? undefined : parseSourceMap(maps.lowering)
      const bundle = maps && parseSourceMap(maps.bundle)
      parsed = bundle && (maps?.lowering === undefined || lowering) ? { lowering, bundle } : null
    }
    return parsed
  }
  let lines: string[] | undefined
  return (node, message) => {
    const start = node.getStart(source)
    const position = source.getLineAndCharacterOfPosition(start)
    const found = indexes()
    if (found !== null) {
      const step = found.lowering
        ? found.lowering.lookup(position.line + 1, position.character + 1)
        : { line: position.line + 1, column: position.character + 1 }
      const original = step && found.bundle.lookup(step.line, step.column)
      if (original) {
        return {
          message,
          file: original.source.replace(/\\/g, '/'),
          line: original.line,
          column: original.column,
          length: node.getEnd() - start,
        }
      }
    }
    lines ??= code.split('\n')
    let module: string | undefined
    for (let line = position.line; line >= 0 && module === undefined; line--) {
      module = MODULE_COMMENT.exec(lines[line] ?? '')?.[1]
    }
    return {
      message: `${message} (line ${position.line + 1} of the bundle before minifying${module === undefined ? '' : `, in ${module}`})`,
    }
  }
}

/**
 * Places a finding about esbuild's output, the text before the lowering
 * (`start` to `end`): through esbuild's map of a development bundle into the
 * developer's file, else at the module that esbuild's comment names nearest
 * above it.
 */
export function locateBeforeLowering(
  text: string,
  bundleMap: string | undefined,
  range: { start: number; end: number },
  message: string,
): Omit<EngineFinding, 'level'> {
  const before = text.slice(0, range.start).split('\n')
  const line = before.length
  const index = bundleMap === undefined ? undefined : parseSourceMap(bundleMap)
  const original = index?.lookup(line, before[before.length - 1].length + 1)
  if (original) {
    return {
      message,
      file: original.source.replace(/\\/g, '/'),
      line: original.line,
      column: original.column,
      length: range.end - range.start,
    }
  }
  const lines = text.split('\n')
  let module: string | undefined
  for (let at = line - 1; at >= 0 && module === undefined; at--) {
    module = MODULE_COMMENT.exec(lines[at] ?? '')?.[1]
  }
  return { message: module === undefined ? message : `${message} (in ${module})` }
}

/** `file:line:column: level: message`, the form `wear sync` prints. */
export const formatEngineFinding = (finding: EngineFinding): string => {
  const where =
    finding.file === undefined
      ? ''
      : `${finding.file}${finding.line === undefined ? '' : `:${finding.line}`}${finding.column === undefined ? '' : `:${finding.column}`}: `
  return `${where}${finding.level}: ${finding.message}`
}
