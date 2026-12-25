import * as ts from 'typescript'
import { parseSourceMap } from './source-map'
import type { SourceMapIndex } from './source-map'

/**
 * What the watch engines lack, and the build-time check of a bundle against
 * it. QuickJS runs the script on watchOS and on Wear OS, from the same sources
 * and with the same shim.
 *
 * The table holds what was measured, nothing more: the probes of the
 * conformance set (packages/cli/conformance/probes.js) ran in each engine as
 * its shell creates it, and conformance.spec.ts checks every entry against
 * their results (conformance/expected/facts.<engine>.json).
 * `eslint.config.mjs` reads `ENGINE_FACTS` from this file's text to keep the
 * runtime packages off the same names, so the array stays a plain literal.
 */

/** An engine of a watch shell. */
export type EngineName = 'quickjs'

export interface EngineFact {
  /** A global function or object: `queueMicrotask`, `URL`. */
  name: string
  /** Engines of the shells that lack it. */
  missing: readonly EngineName[]
}

export const ENGINE_FACTS: readonly EngineFact[] = [
  { name: 'queueMicrotask', missing: ['quickjs'] },
  { name: 'structuredClone', missing: ['quickjs'] },
  { name: 'Intl', missing: ['quickjs'] },
  { name: 'TextEncoder', missing: ['quickjs'] },
  { name: 'URL', missing: ['quickjs'] },
]

/** The engine each platform's shell runs the script in. */
export const PLATFORM_ENGINES: Readonly<Record<string, EngineName>> = {
  watchos: 'quickjs',
  wearos: 'quickjs',
}

/** The engines of `platforms`, each once; a platform without a known engine adds none. */
export const enginesFor = (platforms: readonly string[]): EngineName[] => {
  const engines: EngineName[] = []
  for (const platform of platforms) {
    const engine: EngineName | undefined = PLATFORM_ENGINES[platform]
    if (engine !== undefined && !engines.includes(engine)) engines.push(engine)
  }
  return engines
}

/**
 * The cap of the engine's heap, in bytes: 64 MB (`JS_SetMemoryLimit`, the
 * default of `wear_set_limits` in the shim), on watchOS and on Wear OS. An
 * entry over the cap fails with `ENGINE_MEMORY_MESSAGE` and the app goes on.
 */
export const QUICKJS_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024

/** The error of an entry that went over the memory cap. */
export const ENGINE_MEMORY_MESSAGE = 'script failed: out of memory or uncatchable error'

const ENGINE_LABEL: Record<EngineName, string> = { quickjs: 'QuickJS' }

const PLATFORM_LABEL: Record<string, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/**
 * The name of each engine of a project in its findings, with the platforms
 * of `platforms` that run it: `QuickJS (watchOS, Wear OS)`.
 */
export const engineLabels = (platforms: readonly string[]): Partial<Record<EngineName, string>> => {
  const labels: Partial<Record<EngineName, string>> = {}
  for (const engine of enginesFor(platforms)) {
    const names = platforms
      .filter(platform => PLATFORM_ENGINES[platform] === engine)
      .map(platform => PLATFORM_LABEL[platform] ?? platform)
    labels[engine] = `${ENGINE_LABEL[engine]} (${names.join(', ')})`
  }
  return labels
}

/** One finding of the check, at a place in the developer's source when the maps tell it. */
export interface EngineFinding {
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

/** The maps of a development bundle; see `buildDeviceBundleDetailed`. */
export interface EngineCheckMaps {
  /** esbuild's map: the bundle to the developer's source files. */
  bundle: string
}

export interface EngineCheckOptions {
  /** The engines to check for: those of the platforms the project has added. */
  engines: readonly EngineName[]
  /** The name of each engine in the messages (`engineLabels`); `QuickJS` otherwise. */
  labels?: Partial<Record<EngineName, string>>
  /** With the maps of a development bundle, findings point into the developer's files. */
  maps?: EngineCheckMaps
}

const MODULE_COMMENT = /^\s*\/\/ (\S+\.(?:[cm]?[jt]sx?|json))\s*$/

/**
 * Names a 1-based line of the bundle, with the module that esbuild's comment
 * names nearest above it, for a problem no map places.
 */
export function bundleLine(lines: readonly string[], line: number): string {
  let module: string | undefined
  for (let at = line - 1; at >= 0 && module === undefined; at--) {
    module = MODULE_COMMENT.exec(lines[at] ?? '')?.[1]
  }
  return `line ${line} of the bundle before minifying${module === undefined ? '' : `, in ${module}`}`
}

/**
 * Reports what `code`, the device bundle before minifying, uses that an
 * engine of `engines` lacks: a missing global that the bundle does not declare
 * and that no `typeof` test guards, which fails when it runs.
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
  const globals = new Map(facts.map(fact => [fact.name, fact]))

  const source = ts.createSourceFile('app.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const declared = declaredNames(source)
  const locate = locator(code, source, options.maps)
  const findings: EngineFinding[] = []
  const visit = (node: ts.Node): void => {
    const fact = ts.isIdentifier(node) ? globals.get(node.text) : undefined
    if (
      ts.isIdentifier(node) &&
      fact !== undefined &&
      !declared.has(node.text) &&
      isReference(node) &&
      !isGuarded(node, test => mentionsTypeof(test, node.text))
    ) {
      findings.push(
        locate(
          node,
          `${lacking(fact)} has no ${node.text}; this fails when it runs there. Guard it with a typeof test or leave it out.`,
        ),
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

/** Every name the bundle declares: variables, functions, classes, parameters, catch bindings. */
function declaredNames(source: ts.SourceFile): Set<string> {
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

/** Whether `test` contains `typeof <name>`. */
function mentionsTypeof(test: ts.Node, name: string): boolean {
  if (ts.isTypeOfExpression(test)) {
    const operand = test.expression
    if (ts.isIdentifier(operand) && operand.text === name) return true
  }
  return ts.forEachChild(test, child => mentionsTypeof(child, name) || undefined) === true
}

/**
 * Places a finding: through the map of a development bundle into the
 * developer's file, else at the line of the bundle, with the module that
 * esbuild's comment names nearest above it.
 */
function locator(
  code: string,
  source: ts.SourceFile,
  maps: EngineCheckMaps | undefined,
): (node: ts.Node, message: string) => EngineFinding {
  let parsed: SourceMapIndex | null | undefined
  const index = (): SourceMapIndex | null => {
    if (parsed === undefined) parsed = (maps && parseSourceMap(maps.bundle)) ?? null
    return parsed
  }
  let lines: string[] | undefined
  return (node, message) => {
    const start = node.getStart(source)
    const position = source.getLineAndCharacterOfPosition(start)
    const original = index()?.lookup(position.line + 1, position.character + 1)
    if (original) {
      return {
        message,
        file: original.source.replace(/\\/g, '/'),
        line: original.line,
        column: original.column,
        length: node.getEnd() - start,
      }
    }
    lines ??= code.split('\n')
    return { message: `${message} (${bundleLine(lines, position.line + 1)})` }
  }
}

/** `file:line:column: warning: message`, the form `wear sync` prints. */
export const formatEngineFinding = (finding: EngineFinding): string => {
  const where =
    finding.file === undefined
      ? ''
      : `${finding.file}${finding.line === undefined ? '' : `:${finding.line}`}${finding.column === undefined ? '' : `:${finding.column}`}: `
  return `${where}warning: ${finding.message}`
}
