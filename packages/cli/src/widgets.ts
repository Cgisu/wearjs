import * as fs from 'fs'
import * as path from 'path'
import * as ts from 'typescript'
import { NATIVE_ICONS } from './platforms/icon-table'

/**
 * The app's widgets, read from `<appDir>/widgets.ts` (or `.js`). The file is
 * parsed and never run: a declaration holds data only, so its syntax tree
 * says everything the native projects need.
 */

export type WidgetTemplate = 'progress' | 'value' | 'countdown'

/** What a shell stores and draws for a widget; `WidgetContent` of `@wearjs/plugin-widgets`. */
export type WidgetContent =
  | { text: string; label: string; progress: number }
  | { text: string; label: string; unit?: string }
  | { endsAt: number; label: string; done: string }

/** One widget as the generators write it into the native projects. */
export interface WidgetEntry {
  id: string
  name: string
  description: string
  template: WidgetTemplate
  icon?: string
  /** `#RRGGBB`. */
  tint: string
  /** Wear OS: also a tile. */
  tile: boolean
  /** watchOS: hidden while the watch is locked or dimmed, when the system hides private values. */
  sensitive: boolean
  open?: { route: string; params?: Record<string, unknown> }
  /** What the widget shows until the app publishes. */
  placeholder: WidgetContent
}

/** The names the declaration file can have in the app folder. */
export const WIDGET_FILES = ['widgets.ts', 'widgets.js'] as const

export const WIDGET_LIMITS = {
  widgets: 8,
  name: 30,
  description: 80,
  text: 80,
  /** Of a route, as in a notification's `open`. */
  route: 64,
  /** The JSON of `open.params`, in UTF-8 bytes. */
  params: 4096,
} as const

const DEFAULT_TINT = '#4DDC8C'
const ID = /^[a-z][A-Za-z0-9]{0,31}$/
const VALUE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g

/** The icons a widget can show: the names of the icon set that have path data. */
export const WIDGET_ICONS: readonly string[] = NATIVE_ICONS.filter(
  icon => icon.path !== undefined,
).map(icon => icon.name)

type Values = Record<string, string | number>

/** The project's declaration file, or undefined when it has none. */
export function widgetsFile(projectDir: string, appDir: string): string | undefined {
  const found = WIDGET_FILES.map(name => path.join(projectDir, appDir, name)).filter(file =>
    fs.existsSync(file),
  )
  if (found.length > 1) {
    throw new Error(
      `Both "${appDir}/widgets.ts" and "${appDir}/widgets.js" exist. Keep one and remove the other.`,
    )
  }
  return found[0]
}

/** The widgets of the project, for a build with the `widgets` capability on. */
export function readWidgets(projectDir: string, appDir: string): WidgetEntry[] {
  const file = widgetsFile(projectDir, appDir)
  if (file === undefined) {
    throw new Error(
      `capabilities.widgets is on and "${appDir}/widgets.ts" does not exist. Declare the widgets there with defineWidgets, or turn the capability off.`,
    )
  }
  return parseWidgets(fs.readFileSync(file, 'utf8'), `${appDir}/${path.basename(file)}`)
}

/** The widgets declared by `code`; `name` is the file's name in the messages. */
export function parseWidgets(code: string, name: string): WidgetEntry[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true)
  const fail = (node: ts.Node, message: string): never => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source))
    throw new Error(`${name}:${line + 1}:${character + 1}: ${message}`)
  }
  const constants = new Map<string, ts.Expression>()
  let call: ts.CallExpression | undefined
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    if (!(statement.declarationList.flags & ts.NodeFlags.Const)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue
      const value = bare(declaration.initializer)
      const exported = statement.modifiers?.some(
        modifier => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
      if (declaration.name.text === 'widgets' && exported && ts.isCallExpression(value)) {
        call = value
      } else {
        constants.set(declaration.name.text, value)
      }
    }
  }
  if (
    call === undefined ||
    !ts.isIdentifier(call.expression) ||
    call.expression.text !== 'defineWidgets' ||
    call.arguments.length !== 1
  ) {
    throw new Error(`${name} must contain "export const widgets = defineWidgets({ … })".`)
  }

  const reader = new Reader(constants, fail)
  const widgets = reader.object(call.arguments[0], 'the argument of defineWidgets')
  const ids = [...widgets.keys()]
  if (ids.length === 0) fail(call, 'defineWidgets needs at least one widget')
  if (ids.length > WIDGET_LIMITS.widgets) {
    fail(call, `there are ${ids.length} widgets; the limit is ${WIDGET_LIMITS.widgets}`)
  }
  const seen = new Set<string>()
  return ids.map(id => {
    const { key, value } = widgets.get(id)!
    if (!ID.test(id)) {
      fail(
        key,
        `the widget id ${JSON.stringify(id)} must be 1 to 32 letters and digits and start with a lower-case letter`,
      )
    }
    // The ids name files and classes, which a Mac's file system does not tell apart by case.
    if (seen.has(id.toLowerCase())) fail(key, `two widget ids differ only in case: ${id}`)
    seen.add(id.toLowerCase())
    return readWidget(id, value, reader, fail)
  })
}

type Fail = (node: ts.Node, message: string) => never
type Properties = Map<string, { key: ts.Node; value: ts.Expression }>

/** An expression without parentheses and type annotations (`as const`, `satisfies T`). */
function bare(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression
  }
  return node
}

/** Reads data out of the syntax tree; anything that would have to run is refused. */
class Reader {
  private readonly following = new Set<string>()

  constructor(
    private readonly constants: ReadonlyMap<string, ts.Expression>,
    private readonly fail: Fail,
  ) {}

  /** The properties of an object written out in the file. */
  object(expression: ts.Expression, what: string): Properties {
    return this.follow(expression, node => {
      if (!ts.isObjectLiteralExpression(node)) return this.fail(node, `${what} must be an object`)
      const properties: Properties = new Map()
      for (const property of node.properties) {
        const shorthand = ts.isShorthandPropertyAssignment(property)
        if (!shorthand && !ts.isPropertyAssignment(property)) {
          return this.fail(property, NOT_DATA)
        }
        const { name } = property
        if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name)) {
          return this.fail(name, NOT_DATA)
        }
        if (properties.has(name.text)) this.fail(name, `${name.text} is given twice`)
        properties.set(name.text, {
          key: name,
          value: shorthand ? (name as ts.Identifier) : property.initializer,
        })
      }
      return properties
    })
  }

  /** The value an expression stands for, as JSON data. */
  data(expression: ts.Expression): unknown {
    return this.follow(expression, node => {
      if (ts.isStringLiteralLike(node)) return node.text
      if (ts.isNumericLiteral(node)) return Number(node.text)
      if (
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.MinusToken &&
        ts.isNumericLiteral(node.operand)
      ) {
        return -Number(node.operand.text)
      }
      if (node.kind === ts.SyntaxKind.TrueKeyword) return true
      if (node.kind === ts.SyntaxKind.FalseKeyword) return false
      if (node.kind === ts.SyntaxKind.NullKeyword) return null
      if (ts.isArrayLiteralExpression(node)) return node.elements.map(item => this.data(item))
      if (ts.isObjectLiteralExpression(node)) {
        return Object.fromEntries(
          [...this.object(node, 'it')].map(([key, { value }]) => [key, this.data(value)]),
        )
      }
      return this.fail(node, NOT_DATA)
    })
  }

  /** `read` on the expression, or on the constant of this file that it names. */
  private follow<T>(expression: ts.Expression, read: (node: ts.Expression) => T): T {
    const node = bare(expression)
    if (!ts.isIdentifier(node)) return read(node)
    const constant = this.constants.get(node.text)
    if (constant === undefined || this.following.has(node.text)) return this.fail(node, NOT_DATA)
    this.following.add(node.text)
    try {
      return this.follow(constant, read)
    } finally {
      this.following.delete(node.text)
    }
  }
}

const NOT_DATA =
  'a widget declaration holds data only: texts, numbers, true, false, lists, objects, and constants of this file'

const COMMON = [
  'name',
  'description',
  'template',
  'values',
  'show',
  'open',
  'tile',
  'tint',
  'sensitive',
]

/** The properties of `show`, by template: the required ones, then the others. */
const SHOW: Record<WidgetTemplate, { required: string[]; optional: string[] }> = {
  progress: { required: ['value', 'max', 'text'], optional: ['label', 'icon'] },
  value: { required: ['text'], optional: ['unit', 'label', 'icon'] },
  countdown: { required: ['endsAt', 'done'], optional: ['label', 'icon'] },
}

/** The properties of `show` that name a number of `values`. */
const NUMBER_NAMES = ['value', 'max', 'endsAt']

function readWidget(id: string, node: ts.Expression, reader: Reader, fail: Fail): WidgetEntry {
  const properties = reader.object(node, `the widget ${id}`)
  const only = (given: Properties, allowed: readonly string[], what: string): void => {
    for (const [key, { key: at }] of given) {
      if (!allowed.includes(key)) {
        fail(at, `${what} has no ${key}; it takes ${allowed.join(', ')}`)
      }
    }
  }
  const text = (given: Properties, key: string, limit: number, what: string): string => {
    const property = given.get(key)
    if (property === undefined) return fail(node, `${what} needs ${key}`)
    const value = reader.data(property.value)
    if (typeof value !== 'string' || value.trim() === '' || value.length > limit) {
      return fail(property.value, `${key} of ${what} must be a text of 1 to ${limit} characters`)
    }
    return value
  }
  const flag = (key: string): boolean => {
    const property = properties.get(key)
    if (property === undefined) return false
    const value = reader.data(property.value)
    return typeof value === 'boolean'
      ? value
      : fail(property.value, `${key} of ${id} must be true or false`)
  }

  only(properties, COMMON, id)
  const name = text(properties, 'name', WIDGET_LIMITS.name, id)
  const description = properties.has('description')
    ? text(properties, 'description', WIDGET_LIMITS.description, id)
    : name

  const given = properties.get('template')
  const template = (given && reader.data(given.value)) as WidgetTemplate
  if (!Object.prototype.hasOwnProperty.call(SHOW, String(template))) {
    fail(given?.value ?? node, `template of ${id} must be progress, value or countdown`)
  }

  const valuesNode = properties.get('values')
  if (valuesNode === undefined) return fail(node, `${id} needs values`)
  const values: Values = {}
  for (const [key, { key: at, value }] of reader.object(valuesNode.value, `values of ${id}`)) {
    const data = reader.data(value)
    if (!VALUE_NAME.test(key)) fail(at, `a value's name has letters, digits and _ only: ${key}`)
    if (typeof data !== 'string' && typeof data !== 'number') {
      return fail(value, `the value ${key} of ${id} must be a text or a number`)
    }
    values[key] = data
  }

  const showNode = properties.get('show')
  if (showNode === undefined) return fail(node, `${id} needs show`)
  const showProperties = reader.object(showNode.value, `show of ${id}`)
  const { required, optional } = SHOW[template]
  only(showProperties, [...required, ...optional], `show of a ${template} widget`)
  const show: Record<string, string> = {}
  for (const key of [...required, ...optional]) {
    if (optional.includes(key) && !showProperties.has(key)) continue
    const value = text(showProperties, key, WIDGET_LIMITS.text, `show of ${id}`)
    const at = showProperties.get(key)!.value
    if (NUMBER_NAMES.includes(key)) {
      if (typeof values[value] !== 'number') {
        fail(at, `${key} of ${id} must name a number of its values; ${value} is none`)
      }
    } else if (key === 'icon') {
      if (!WIDGET_ICONS.includes(value)) {
        fail(at, `a widget cannot show the icon ${value}; it can show ${WIDGET_ICONS.join(', ')}`)
      }
    } else {
      for (const [, used] of value.matchAll(PLACEHOLDER)) {
        if (!Object.prototype.hasOwnProperty.call(values, used)) {
          fail(at, `${key} of ${id} uses {${used}}, which is not one of its values`)
        }
      }
    }
    show[key] = value
  }

  let tint: string = DEFAULT_TINT
  if (properties.has('tint')) {
    const at = properties.get('tint')!.value
    const value = reader.data(at)
    if (typeof value !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(value)) {
      return fail(at, `tint of ${id} must be a color such as "${DEFAULT_TINT}"`)
    }
    tint = value.toUpperCase()
  }

  return {
    id,
    name,
    description,
    template,
    ...(show.icon === undefined ? {} : { icon: show.icon }),
    tint,
    tile: flag('tile'),
    sensitive: flag('sensitive'),
    ...(properties.has('open')
      ? { open: readOpen(id, properties.get('open')!.value, reader, fail, only, text) }
      : {}),
    placeholder: widgetContent(name, template, show, values),
  }
}

function readOpen(
  id: string,
  node: ts.Expression,
  reader: Reader,
  fail: Fail,
  only: (given: Properties, allowed: readonly string[], what: string) => void,
  text: (given: Properties, key: string, limit: number, what: string) => string,
): { route: string; params?: Record<string, unknown> } {
  const open = reader.object(node, `open of ${id}`)
  only(open, ['route', 'params'], `open of ${id}`)
  const route = text(open, 'route', WIDGET_LIMITS.route, `open of ${id}`)
  const given = open.get('params')
  if (given === undefined) return { route }
  reader.object(given.value, `params of ${id}`)
  const params = reader.data(given.value) as Record<string, unknown>
  const size = Buffer.byteLength(JSON.stringify(params))
  if (size > WIDGET_LIMITS.params) {
    fail(
      given.value,
      `params of ${id} are ${size} bytes as JSON; the limit is ${WIDGET_LIMITS.params}`,
    )
  }
  return { route, params }
}

/**
 * The content of a widget for these values, as `widgetContent` of
 * `@wearjs/plugin-widgets` makes it when the app publishes (the CLI does not
 * depend on the package; `widgets.spec.ts` compares the two).
 */
export function widgetContent(
  name: string,
  template: WidgetTemplate,
  show: Readonly<Record<string, string>>,
  values: Values,
): WidgetContent {
  const fill = (pattern: string): string =>
    pattern.replace(PLACEHOLDER, (_, key: string) => String(values[key]))
  const label = fill(show.label ?? name)
  if (template === 'progress') {
    const part = Number(values[show.value]) / Number(values[show.max])
    return {
      text: fill(show.text),
      label,
      progress: part > 0 && part < Infinity ? Math.min(1, part) : 0,
    }
  }
  if (template === 'countdown') {
    return {
      endsAt: Math.max(0, Math.round(Number(values[show.endsAt]))),
      label,
      done: fill(show.done),
    }
  }
  return {
    text: fill(show.text),
    label,
    ...(show.unit === undefined ? {} : { unit: fill(show.unit) }),
  }
}
