import * as ts from 'typescript'
import { NODE_SPECS } from '@wearjs/ui/schema'
import type { NodeSpec, PropSpec } from '@wearjs/ui/schema'

/**
 * Snippets for the builders an app author writes, generated from NODE_SPECS
 * (the node types, their props and the documented order of the props) and from
 * the real parameter lists of the builder functions (which props are passed as
 * a positional argument and which in the props object). A new node type gets a
 * snippet without an edit here.
 *
 * Format: code.visualstudio.com/docs/editor/userdefinedsnippets
 * (tab stops `$1`, placeholders `${1:text}`, choices `${1|a,b|}`, final stop
 * `$0`; `$`, `}` and `\` are escaped with a backslash).
 */

export interface BuilderShape {
  /** Parameters passed by position, in order. */
  positional: string[]
  /** True when the builder takes a props object after them. */
  hasProps: boolean
}

export interface Snippet {
  prefix: string[]
  body: string[]
  description: string
}

const parametersOf = (
  declaration: ts.VariableDeclaration,
): readonly ts.ParameterDeclaration[] | undefined => {
  const initializer = declaration.initializer
  if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
    return initializer.parameters
  }
  // In a declaration file: `export declare const text: (value: string, ...) => TextNode`.
  if (declaration.type && ts.isFunctionTypeNode(declaration.type)) {
    return declaration.type.parameters
  }
  return undefined
}

/**
 * Read how each exported builder is called from its source (`builders.ts`) or
 * declaration file (`builders.d.ts`): a parameter whose type is an object type,
 * or a type named `<Something>Props`, is the props object, any other parameter
 * is positional.
 */
export const readBuilderShapes = (
  source: string,
  fileName = 'builders.ts',
): Map<string, BuilderShape> => {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true)
  const shapes = new Map<string, BuilderShape>()
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue
    }
    for (const declaration of statement.declarationList.declarations) {
      const parameters = ts.isIdentifier(declaration.name) ? parametersOf(declaration) : undefined
      if (!parameters || !ts.isIdentifier(declaration.name)) {
        continue
      }
      const shape: BuilderShape = { positional: [], hasProps: false }
      for (const parameter of parameters) {
        if (
          parameter.type &&
          (ts.isTypeLiteralNode(parameter.type) ||
            (ts.isTypeReferenceNode(parameter.type) &&
              /Props$/.test(parameter.type.typeName.getText(file))))
        ) {
          shape.hasProps = true
        } else if (ts.isIdentifier(parameter.name)) {
          shape.positional.push(parameter.name.text)
        }
      }
      shapes.set(declaration.name.text, shape)
    }
  }
  return shapes
}

const escapeText = (text: string): string => text.replace(/[\\$}]/g, char => `\\${char}`)
const escapeChoice = (text: string): string => text.replace(/[\\$},|]/g, char => `\\${char}`)

/** Parameter list of the handler a prop takes, by prop name (see the handler docs in NODE_SPECS). */
const HANDLER_PARAMETERS: Readonly<Record<string, string>> = {
  onSelect: 'id',
  onChange: 'value',
}

class Stops {
  private next = 1
  take(): number {
    return this.next++
  }
}

/**
 * Starting numbers that make a fresh snippet valid: the upper bound and the step of
 * a slider or stepper must not equal the lower bound, so they start at 1 and 0.1,
 * and an input's maxLength must hold its starting value.
 */
const NUMBER_STARTS: Readonly<Record<string, string>> = { max: '1', step: '0.1', maxLength: '100' }

/**
 * Props a snippet leaves out, by builder: a picker takes either options or a
 * range, and its snippet is the options form; the motion hint of a text or a
 * metric is taken only beside a key, which a snippet does not write.
 */
const LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
  picker: ['min', 'max', 'step', 'minDigits', 'unit'],
  text: ['animate'],
  metric: ['animate'],
}

const placeholder = (stops: Stops, text: string): string =>
  `\${${stops.take()}:${escapeText(text)}}`

const valueFor = (name: string, prop: PropSpec, stops: Stops, indent: string): string => {
  switch (prop.kind) {
    case 'string':
      return `'${placeholder(stops, name)}'`
    case 'number':
      return placeholder(stops, NUMBER_STARTS[name] ?? String(prop.range ? prop.range[0] : 0))
    case 'boolean':
      return placeholder(stops, 'false')
    case 'enum':
    case 'color':
      return `'\${${stops.take()}|${(prop.values ?? []).map(escapeChoice).join(',')}|}'`
    case 'handler':
      return placeholder(stops, `(${HANDLER_PARAMETERS[name] ?? ''}) => {}`)
    case 'nodes':
      return `[\n${indent}\t\${${stops.take()}}\n${indent}]`
    case 'items': {
      const fields = Object.entries(prop.itemProps ?? {})
        .filter(([, item]) => item.required)
        .map(([key]) => `${key}: '${placeholder(stops, key)}'`)
      return `[{ ${fields.join(', ')} }]`
    }
  }
}

/** One snippet for a node type, using its W* component name. */
export const snippetFor = (spec: NodeSpec, shape: BuilderShape): Snippet => {
  const props = spec.props as Readonly<Record<string, PropSpec>>
  const stops = new Stops()
  const names = Object.keys(props)
  for (const name of shape.positional) {
    if (!(name in props)) {
      throw new Error(`${spec.builder}: positional parameter "${name}" is not a prop in NODE_SPECS`)
    }
  }
  const args: string[] = shape.positional.map(name =>
    valueFor(name, props[name] as PropSpec, stops, ''),
  )
  const leftOut = LEFT_OUT[spec.builder] ?? []
  const objectProps = names.filter(
    name => !shape.positional.includes(name) && !leftOut.includes(name),
  )
  if (shape.hasProps && objectProps.length > 0) {
    const fields = objectProps.map(
      name => `\t${name}: ${valueFor(name, props[name] as PropSpec, stops, '\t')},`,
    )
    args.push(`{\n${fields.join('\n')}\n}`)
  } else if (!shape.hasProps && objectProps.length > 0) {
    throw new Error(`${spec.builder}: props ${objectProps.join(', ')} have no parameter to go in`)
  }
  const call = `${spec.component}(${args.join(', ')})$0`
  return {
    prefix: [spec.component],
    body: call.split('\n'),
    description: `${spec.summary} (${spec.component} from @wearjs/ui)`,
  }
}

/** The whole snippets file: one entry per node type, in NODE_SPECS order. */
export const generateSnippets = (
  buildersSource: string,
  fileName = 'builders.ts',
): Record<string, Snippet> => {
  const shapes = readBuilderShapes(buildersSource, fileName)
  const snippets: Record<string, Snippet> = {}
  for (const spec of Object.values(NODE_SPECS) as NodeSpec[]) {
    const shape = shapes.get(spec.builder)
    if (!shape) {
      throw new Error(`No builder named "${spec.builder}" found in ${fileName}`)
    }
    snippets[`wear.js ${spec.component}`] = snippetFor(spec, shape)
  }
  return snippets
}

/** Replace tab stops by their default text, giving the code the snippet inserts. */
export const expandSnippet = (body: readonly string[]): string =>
  body
    .join('\n')
    .replace(/\$\{\d+\|((?:\\.|[^|\\])*)\|\}/g, (_all, choices: string) => {
      const first = /^(?:\\.|[^,\\])*/.exec(choices)?.[0] ?? ''
      return first
    })
    .replace(/\$\{\d+:((?:\\.|[^}\\])*)\}/g, (_all, text: string) => text)
    .replace(/\$\{\d+\}|\$\d+/g, '')
    .replace(/\\(.)/g, '$1')
