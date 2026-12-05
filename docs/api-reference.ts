/**
 * JavaScript API reference of the public packages, read from their
 * TypeScript sources with the compiler API, so it cannot drift from the code.
 *
 * Each package's entry point (`src/index.ts`) is compiled once; the
 * signatures come from the declarations TypeScript emits for it (bodies,
 * initializers and private members removed, inferred types written out), and
 * the descriptions from the TSDoc comments in the sources. The Markdown is
 * formatted with the repository's prettier settings, so a page passes
 * `prettier --check` unchanged. `docs/api-reference.spec.ts` compares the
 * committed pages under `docs/api/` with this output.
 */
import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import * as ts from 'typescript'

const ROOT = path.resolve(__dirname, '..')

/** Where the pages are written, relative to the repository. */
export const API_DIR = path.join('docs', 'api')

/** A public package with a page in the reference. */
export interface ApiPackage {
  /** npm name, `@wearjs/core`. */
  name: string
  /** Package directory relative to the repository, `packages/core`. */
  dir: string
  /** Page path relative to the repository, `docs/api/core.md`. */
  page: string
  /** The `description` of its package.json. */
  description: string
}

/** A rendered page and the exports on it that have no TSDoc. */
export interface ApiPage {
  pkg: ApiPackage
  markdown: string
  undocumented: string[]
  undocumentedMembers: string[]
}

/** `@wearjs/core`, `@wearjs/ui`, `@wearjs/wearx`, `@wearjs/testing`, then every plugin, by name. */
export function apiPackages(): ApiPackage[] {
  const plugins = fs
    .readdirSync(path.join(ROOT, 'packages', 'plugins'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join('packages', 'plugins', entry.name))
    .filter(dir => fs.existsSync(path.join(ROOT, dir, 'src', 'index.ts')))
    .sort()
  return [
    path.join('packages', 'core'),
    path.join('packages', 'ui'),
    path.join('packages', 'wearx'),
    path.join('packages', 'testing'),
    ...plugins,
  ].map(dir => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'package.json'), 'utf8'))
    const name: string = manifest.name
    return {
      name,
      dir: dir.split(path.sep).join('/'),
      page: [API_DIR.split(path.sep).join('/'), `${name.replace(/^@wearjs\//, '')}.md`].join('/'),
      description: String(manifest.description ?? ''),
    }
  })
}

/* ------------------------------------------------------------------ */
/* Compiling                                                           */
/* ------------------------------------------------------------------ */

function compilerOptions(): ts.CompilerOptions {
  const file = ts.readConfigFile(path.join(ROOT, 'tsconfig.json'), ts.sys.readFile)
  const { options } = ts.parseJsonConfigFileContent(file.config, ts.sys, ROOT)
  const paths: ts.MapLike<string[]> = {}
  for (const name of ['core', 'ui', 'wearx', 'testing']) {
    paths[`@wearjs/${name}`] = [`./packages/${name}/src`]
  }
  paths['@wearjs/plugin-*'] = ['./packages/plugins/*/src']
  return {
    ...options,
    // Resolve every workspace package to its sources, built or not.
    baseUrl: ROOT,
    paths,
    noEmit: false,
    declaration: true,
    emitDeclarationOnly: true,
    declarationMap: false,
    sourceMap: false,
    removeComments: false,
    outDir: path.join(ROOT, '.api-reference'),
    rootDir: ROOT,
  }
}

interface Compiled {
  program: ts.Program
  checker: ts.TypeChecker
  /** The emitted declaration file of each source file, parsed. */
  declarations: Map<string, ts.SourceFile>
}

function compile(entries: string[]): Compiled {
  const program = ts.createProgram(entries, compilerOptions())
  const declarations = new Map<string, ts.SourceFile>()
  program.emit(
    undefined,
    (fileName, text, _bom, _onError, sources) => {
      if (!fileName.endsWith('.d.ts') || !sources) return
      const parsed = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
      singleLineTypes(parsed)
      for (const source of sources) declarations.set(source.fileName, parsed)
    },
    undefined,
    true,
  )
  return { program, checker: program.getTypeChecker(), declarations }
}

/**
 * The emitter writes every object type over several lines; printed on one
 * line, prettier decides where to break them, as it does for the sources.
 */
function singleLineTypes(node: ts.Node): void {
  if (ts.isTypeLiteralNode(node) || ts.isMappedTypeNode(node)) {
    ts.setEmitFlags(node, ts.EmitFlags.SingleLine)
  }
  ts.forEachChild(node, singleLineTypes)
}

/* ------------------------------------------------------------------ */
/* Exports                                                             */
/* ------------------------------------------------------------------ */

type Kind = 'function' | 'class' | 'constant' | 'interface' | 'type'

const SECTIONS: { kind: Kind; title: string }[] = [
  { kind: 'function', title: 'Functions' },
  { kind: 'class', title: 'Classes' },
  { kind: 'constant', title: 'Constants' },
  { kind: 'interface', title: 'Interfaces' },
  { kind: 'type', title: 'Types' },
]

interface Member {
  name: string
  doc: string
}

interface Entry {
  name: string
  kind: Kind
  code: string[]
  doc: string
  members: Member[]
  undocumentedMembers: string[]
}

/** Case-insensitive, then by code unit: the same order on every machine. */
const byName = (a: string, b: string): number => {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  if (x !== y) return x < y ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

const isPrivateMember = (member: ts.Node): boolean => {
  const name = (member as { name?: ts.Node }).name
  if (name && ts.isPrivateIdentifier(name)) return true
  const flags = ts.getCombinedModifierFlags(member as ts.Declaration)
  return (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0
}

function kindOf(symbol: ts.Symbol, checker: ts.TypeChecker): Kind {
  const declarations = symbol.declarations ?? []
  if (declarations.some(ts.isClassDeclaration)) return 'class'
  if (declarations.some(ts.isFunctionDeclaration)) return 'function'
  const variable = declarations.find(ts.isVariableDeclaration)
  if (variable) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, variable)
    return type.getCallSignatures().length > 0 && type.getProperties().length === 0
      ? 'function'
      : 'constant'
  }
  if (declarations.some(ts.isEnumDeclaration)) return 'type'
  if (declarations.some(ts.isInterfaceDeclaration)) return 'interface'
  return 'type'
}

const declaredName = (statement: ts.Statement): string[] => {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations
      .map(declaration => declaration.name)
      .filter(ts.isIdentifier)
      .map(name => name.text)
  }
  const name = (statement as { name?: ts.Node }).name
  return name && ts.isIdentifier(name) ? [name.text] : []
}

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed })

const withoutModifiers = (text: string): string =>
  text.replace(/^(?:export\s+)?(?:default\s+)?(?:declare\s+)?/, '')

/** Declarations of `local` in the emitted file, printed without bodies or private members. */
function printDeclarations(
  compiled: Compiled,
  source: ts.Declaration,
  local: string,
  exported: string,
  asFunction: boolean,
): string[] {
  const dts = compiled.declarations.get(source.getSourceFile().fileName)
  if (!dts) throw new Error(`No declarations were emitted for ${source.getSourceFile().fileName}`)
  const statements = dts.statements.filter(statement => declaredName(statement).includes(local))
  if (statements.length === 0) {
    throw new Error(`${local} is missing from the declarations of ${dts.fileName}`)
  }
  return statements.map(statement => {
    let node: ts.Node = statement
    if (ts.isClassDeclaration(statement)) {
      node = ts.factory.updateClassDeclaration(
        statement,
        statement.modifiers,
        statement.name,
        statement.typeParameters,
        statement.heritageClauses,
        statement.members.filter(member => !isPrivateMember(member)),
      )
    }
    if (ts.isVariableStatement(statement)) {
      const declaration = statement.declarationList.declarations.find(
        item => ts.isIdentifier(item.name) && item.name.text === local,
      )!
      if (asFunction && declaration.type && ts.isFunctionTypeNode(declaration.type)) {
        node = ts.factory.createFunctionDeclaration(
          undefined,
          undefined,
          exported,
          declaration.type.typeParameters,
          declaration.type.parameters,
          declaration.type.type,
          undefined,
        )
      } else {
        node = ts.factory.createVariableStatement(
          undefined,
          ts.factory.createVariableDeclarationList([declaration], ts.NodeFlags.Const),
        )
      }
    }
    // Types the emitter wrote as `import('./builders').TapHandler` are exports
    // of the same package, so the bare name is enough.
    let text = withoutModifiers(printer.printNode(ts.EmitHint.Unspecified, node, dts)).replace(
      /\bimport\((['"])[^'"]*\1\)\./g,
      '',
    )
    if (local !== exported) {
      text = text.replace(new RegExp(`\\b${local}\\b`), exported)
    }
    return text
  })
}

/* ------------------------------------------------------------------ */
/* Comments                                                            */
/* ------------------------------------------------------------------ */

/** Resolves a `{@link name}` target to a Markdown link or inline code. */
type LinkResolver = (name: string, text: string | undefined) => string

/**
 * The comment that documents a declaration, as written. The compiler's
 * JSDoc parser would read a line that starts with `@wearjs/...` as a tag, so
 * the raw text of the closest doc comment is used instead.
 */
function rawComment(node: ts.Node): string {
  const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc)
  const closest = docs[docs.length - 1]
  // A comment set apart by a blank line (a file header) documents no declaration.
  if (
    !closest ||
    /\n[ \t]*\r?\n/.test(node.getSourceFile().text.slice(closest.end, node.getStart()))
  )
    return ''
  return closest
    .getText()
    .replace(/^\/\*\*/, '')
    .replace(/\*\/$/, '')
    .split('\n')
    .map((line, index) => (index === 0 ? line.trim() : line.replace(/^\s*\* ?/, '')))
    .join('\n')
    .trim()
}

const LINK = /\{@link(?:code|plain)?\s+([^\s|}]+)(?:\s*\|?\s*([^}]*))?\}/g

function commentText(node: ts.Node, link: LinkResolver): string {
  return rawComment(node).replace(LINK, (_match, name: string, text: string | undefined) =>
    link(name, text?.trim() || undefined),
  )
}

/** The comments of every declaration of a symbol (overloads, merged declarations), each once. */
function symbolDoc(symbol: ts.Symbol, link: LinkResolver): string {
  const parts: string[] = []
  for (const declaration of symbol.declarations ?? []) {
    const text = commentText(declaration, link)
    if (text && !parts.includes(text)) parts.push(text)
  }
  return parts.join('\n\n')
}

/**
 * The documented members of a class or interface. A member left without a
 * comment because the interface it implements or the type it extends
 * documents it is neither listed again nor counted as undocumented.
 */
function membersOf(
  symbol: ts.Symbol,
  checker: ts.TypeChecker,
  link: LinkResolver,
): { members: Member[]; undocumented: string[] } {
  const members: Member[] = []
  const undocumented: string[] = []
  const seen = new Set<string>()
  for (const declaration of symbol.declarations ?? []) {
    if (!ts.isInterfaceDeclaration(declaration) && !ts.isClassDeclaration(declaration)) continue
    const inherited = (declaration.heritageClauses ?? []).flatMap(clause =>
      clause.types.map(type => checker.getTypeAtLocation(type)),
    )
    for (const member of declaration.members as ts.NodeArray<ts.ClassElement | ts.TypeElement>) {
      if (isPrivateMember(member) || !member.name) continue
      if (ts.isConstructorDeclaration(member) || ts.isClassStaticBlockDeclaration(member)) continue
      const memberSymbol = checker.getSymbolAtLocation(member.name)
      const name = member.name.getText()
      if (!memberSymbol || seen.has(name)) continue
      seen.add(name)
      const doc = symbolDoc(memberSymbol, link)
      if (doc) {
        members.push({ name, doc })
      } else if (
        !inherited.some(type => {
          const base = type.getProperty(name)
          return base !== undefined && symbolDoc(base, link) !== ''
        })
      ) {
        undocumented.push(name)
      }
    }
  }
  return { members, undocumented }
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

/** The anchor a heading gets, with the `-1`, `-2` suffixes of repeated headings. */
function anchorFor(seen: Map<string, number>, heading: string): string {
  const base = heading
    .replace(/[`*~]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-')
  const count = seen.get(base) ?? 0
  seen.set(base, count + 1)
  return count === 0 ? base : `${base}-${count}`
}

const indent = (text: string, by: string): string =>
  text
    .split('\n')
    .map((line, index) => (index === 0 || line === '' ? line : `${by}${line}`))
    .join('\n')

interface Collected {
  pkg: ApiPackage
  entries: Entry[]
}

function collect(pkg: ApiPackage, compiled: Compiled, link: (from: ApiPackage) => LinkResolver) {
  const { program, checker } = compiled
  const entry = program.getSourceFile(path.join(ROOT, pkg.dir, 'src', 'index.ts'))
  if (!entry) throw new Error(`${pkg.dir}/src/index.ts is not in the program`)
  const moduleSymbol = checker.getSymbolAtLocation(entry)
  if (!moduleSymbol) throw new Error(`${pkg.dir}/src/index.ts has no exports`)
  const resolve = link(pkg)
  const entries: Entry[] = checker.getExportsOfModule(moduleSymbol).map(exported => {
    const symbol =
      exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
    const declarations = (symbol.declarations ?? []).filter(
      declaration => !ts.isSourceFile(declaration),
    )
    if (declarations.length === 0) throw new Error(`${exported.name} has no declaration`)
    const kind = kindOf(symbol, checker)
    const code: string[] = []
    const printed = new Set<string>()
    for (const declaration of declarations) {
      for (const text of printDeclarations(
        compiled,
        declaration,
        symbol.name,
        exported.name,
        kind === 'function',
      )) {
        if (!printed.has(text)) {
          printed.add(text)
          code.push(text)
        }
      }
    }
    const { members, undocumented } = membersOf(symbol, checker, resolve)
    return {
      name: exported.name,
      kind,
      code,
      doc: symbolDoc(symbol, resolve),
      members,
      undocumentedMembers: undocumented,
    }
  })
  entries.sort((a, b) => byName(a.name, b.name))
  return { pkg, entries }
}

/** Anchors of every export, per page, in the order the page renders them. */
function anchorsByPage(collected: Collected[]): Map<string, Map<string, string>> {
  const pages = new Map<string, Map<string, string>>()
  for (const { pkg, entries } of collected) {
    const seen = new Map<string, number>()
    const anchors = new Map<string, string>()
    anchorFor(seen, pkg.name)
    anchorFor(seen, 'Contents')
    for (const section of SECTIONS) {
      const inSection = entries.filter(entry => entry.kind === section.kind)
      if (inSection.length === 0) continue
      anchorFor(seen, section.title)
      for (const entry of inSection) anchors.set(entry.name, anchorFor(seen, `\`${entry.name}\``))
    }
    pages.set(pkg.page, anchors)
  }
  return pages
}

function renderPage({ pkg, entries }: Collected, anchors: Map<string, string>): string {
  const lines: string[] = [
    `# ${pkg.name}`,
    `${pkg.description.replace(/\.?$/, '.')}`,
    `This page lists what \`${pkg.dir}/src/index.ts\` exports, with the signatures and comments of the sources. It is generated by \`docs/api-reference.ts\`; \`pnpm reference\` regenerates it, and a test fails when it is out of date.`,
    '## Contents',
  ]
  const contents: string[] = []
  const body: string[] = []
  for (const section of SECTIONS) {
    const inSection = entries.filter(entry => entry.kind === section.kind)
    if (inSection.length === 0) continue
    contents.push(
      `- ${section.title}: ${inSection
        .map(entry => `[\`${entry.name}\`](#${anchors.get(entry.name)})`)
        .join(', ')}`,
    )
    body.push(`## ${section.title}`)
    for (const entry of inSection) {
      body.push(`### \`${entry.name}\``)
      body.push(['```ts', ...entry.code, '```'].join('\n'))
      if (entry.doc) body.push(entry.doc)
      if (entry.members.length > 0) {
        body.push(
          entry.members
            .map(member => `- \`${member.name}\`: ${indent(member.doc, '  ')}`)
            .join('\n'),
        )
      }
    }
  }
  return [...lines, contents.join('\n'), ...body].join('\n\n') + '\n'
}

/**
 * Formats Markdown with the repository's prettier configuration. Prettier is
 * an ES module with an asynchronous API, so it runs in a child process.
 */
export function formatMarkdown(files: { file: string; text: string }[]): string[] {
  const script = `
    import * as prettier from 'prettier'
    let input = ''
    for await (const chunk of process.stdin) input += chunk
    const files = JSON.parse(input)
    const out = []
    for (const { file, text } of files) {
      const options = (await prettier.resolveConfig(file)) ?? {}
      out.push(await prettier.format(text, { ...options, filepath: file }))
    }
    process.stdout.write(JSON.stringify(out))
  `
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    input: JSON.stringify(files.map(({ file, text }) => ({ file: path.join(ROOT, file), text }))),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return JSON.parse(output)
}

/** Every page of the reference, formatted, in the order of {@link apiPackages}. */
export function renderApiReference(packages: ApiPackage[] = apiPackages()): ApiPage[] {
  const compiled = compile(packages.map(pkg => path.join(ROOT, pkg.dir, 'src', 'index.ts')))

  // `{@link name}` points at the export on the same page, else at the page
  // that exports it, else stays inline code.
  let anchors = new Map<string, Map<string, string>>()
  const link =
    (from: ApiPackage): LinkResolver =>
    (name, text) => {
      const label = text ?? `\`${name}\``
      const own = anchors.get(from.page)?.get(name)
      if (own) return `[${label}](#${own})`
      for (const pkg of packages) {
        const anchor = anchors.get(pkg.page)?.get(name)
        if (anchor) return `[${label}](${path.posix.basename(pkg.page)}#${anchor})`
      }
      return text ? `${text} (\`${name}\`)` : `\`${name}\``
    }

  // Anchors depend only on the names, so a first pass collects them and the
  // second renders the comments with working links.
  anchors = anchorsByPage(packages.map(pkg => collect(pkg, compiled, () => () => '')))
  const collected = packages.map(pkg => collect(pkg, compiled, link))
  const markdown = formatMarkdown(
    collected.map(item => ({
      file: item.pkg.page,
      text: renderPage(item, anchors.get(item.pkg.page)!),
    })),
  )
  return collected.map((item, index) => ({
    pkg: item.pkg,
    markdown: markdown[index],
    undocumented: item.entries.filter(entry => !entry.doc).map(entry => entry.name),
    undocumentedMembers: item.entries.flatMap(entry =>
      entry.undocumentedMembers.map(member => `${entry.name}.${member}`),
    ),
  }))
}
