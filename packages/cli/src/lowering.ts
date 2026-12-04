import * as ts from 'typescript'
import { declaredNames } from './engine-facts'

/**
 * Classes through the lowering to ES5 (stage 2 of the device bundle).
 *
 * The TypeScript compiler lowers a class to a function and `__extends`. Two
 * parts of that change what the class does:
 *
 * - A subclass constructor calls its parent as a function
 *   (`_super.call(this, …) || this`). `Error`, its subtypes, `Array` and
 *   `RegExp` return a new object when called that way, so the instance has
 *   the parent's prototype: `instanceof` the subclass is false and the
 *   subclass's methods are missing. `Map`, `Set`, `WeakMap`, `WeakSet`,
 *   `Promise`, the typed arrays, `ArrayBuffer` and `DataView` refuse a call
 *   without `new`, so constructing the subclass throws. `Date`, `String`,
 *   `Number` and `Boolean` return a primitive, so the instance is a plain
 *   object that their methods refuse.
 * - A `super` property that is read or written (not called) becomes a
 *   property of the parent's prototype: a getter runs with `this` set to that
 *   prototype, and a setter writes on it, for every instance.
 *
 * `classLowering` is a transformer that runs before the compiler's own
 * (`transformers.before`), on esbuild's ES2017 output: a class that extends
 * `Error`, an error subtype, `Array` or `RegExp` by its name extends
 * `__wearBuiltin(<name>)` instead, one that extends a built-in that needs
 * `new` extends `__wearBuiltin(<name>, true)`, and a `super` property read
 * or write goes
 * through `__wearSuperGet` / `__wearSuperSet` with the instance. The helpers
 * are ES5 text that the bundler places in front of the bundle
 * (`WEAR_LOWERING_HELPERS`), so the maps of a development bundle count them.
 * What the transform cannot lower is reported, as a warning: a class that
 * extends `Date`, `String`, `Number` or `Boolean`, and a class whose parent
 * is a built-in reached through another name.
 */

/** Built-ins whose subclasses `__wearBuiltin` lowers: called as a function, each returns a new object. */
export const WRAPPED_BUILTINS: readonly string[] = [
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'AggregateError',
  'Array',
  'RegExp',
]

/**
 * Built-ins that throw when called without `new`: `__wearBuiltin(<name>, true)`
 * constructs them with `new` through a bound function, which ES5 has (Rhino
 * has no `Reflect.construct`).
 */
export const CONSTRUCTED_BUILTINS: readonly string[] = [
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Promise',
  'ArrayBuffer',
  'DataView',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
]

/** Built-ins that return a primitive when called without `new`, so a lowered subclass makes plain objects. */
export const PRIMITIVE_BUILTINS: readonly string[] = ['Date', 'String', 'Number', 'Boolean']

const HELPER = {
  builtin: '__wearBuiltin',
  get: '__wearSuperGet',
  set: '__wearSuperSet',
  ref: '__wearSuperRef',
} as const

/**
 * The helpers the transform calls, as ES5 text for the bundler's banner. They
 * need `Object.getPrototypeOf`, `Object.setPrototypeOf`,
 * `Object.getOwnPropertyDescriptor` and `Object.defineProperty`, which each
 * engine has.
 *
 * - `__wearBuiltin(Base, construct)`: a function whose `prototype` is
 *   `Base.prototype` and whose own prototype is `Base` (the statics and
 *   `Symbol.species` are inherited). It calls `Base`, with `new` when
 *   `construct` is true, and gives the result the prototype of the
 *   object under construction, which is the prototype of the class that
 *   `new` named, at every depth of subclassing. An error's `stack` is made
 *   a plain value first: Rhino computes it when it is read and fails with a
 *   host exception that no script can catch when the error's prototype is
 *   not one of its own error objects.
 * - `__wearSuperGet(home, key, receiver)`: the property `key` found from
 *   `home` up the chain, a getter called with `receiver`.
 * - `__wearSuperSet(home, key, value, receiver)`: a setter found from `home`
 *   up the chain called with `receiver`; otherwise the value is set on
 *   `receiver`, as an own property when it has none. A getter without a
 *   setter, or a read-only property, throws a TypeError, as class code does.
 * - `__wearSuperRef(home, key, receiver)`: an object whose `value` setter is
 *   `__wearSuperSet`, the target of a destructuring assignment.
 */
export const WEAR_LOWERING_HELPERS = [
  `var ${HELPER.builtin} = function (Base, construct) {`,
  '  var setProto = Object.setPrototypeOf || function (o, p) { o.__proto__ = p; return o; };',
  '  function Wrapped() {',
  '    var made;',
  '    if (construct) {',
  '      var bound = [null];',
  '      for (var i = 0; i < arguments.length; i++) bound.push(arguments[i]);',
  '      made = new (Function.prototype.bind.apply(Base, bound))();',
  '    } else {',
  '      made = Base.apply(this, arguments);',
  '    }',
  '    var stack = Object.getOwnPropertyDescriptor(made, "stack");',
  '    if (stack && stack.configurable && !stack.get && !stack.set) {',
  '      Object.defineProperty(made, "stack", { value: made.stack, writable: true, enumerable: stack.enumerable, configurable: true });',
  '    }',
  '    setProto(made, Object.getPrototypeOf(this));',
  '    return made;',
  '  }',
  '  Wrapped.prototype = Base.prototype;',
  '  setProto(Wrapped, Base);',
  '  return Wrapped;',
  '};',
  `var ${HELPER.get} = function (home, key, receiver) {`,
  '  for (var o = home; o; o = Object.getPrototypeOf(o)) {',
  '    var d = Object.getOwnPropertyDescriptor(o, key);',
  '    if (d) return d.get ? d.get.call(receiver) : d.set ? undefined : d.value;',
  '  }',
  '};',
  `var ${HELPER.set} = function (home, key, value, receiver) {`,
  '  for (var o = home; o; o = Object.getPrototypeOf(o)) {',
  '    var d = Object.getOwnPropertyDescriptor(o, key);',
  '    if (d) {',
  '      if (d.set) { d.set.call(receiver, value); return value; }',
  '      if (d.get || !d.writable) throw new TypeError("Cannot set property " + String(key));',
  '      break;',
  '    }',
  '  }',
  '  var own = Object.getOwnPropertyDescriptor(receiver, key);',
  '  if (own && (own.get || own.set || !own.writable)) throw new TypeError("Cannot set property " + String(key));',
  '  if (own) receiver[key] = value;',
  '  else Object.defineProperty(receiver, key, { value: value, writable: true, enumerable: true, configurable: true });',
  '  return value;',
  '};',
  `var ${HELPER.ref} = function (home, key, receiver) {`,
  `  return { set value(v) { ${HELPER.set}(home, key, v, receiver); } };`,
  '};',
].join('\n')

/** A class the transform leaves as it is, at its `extends` expression in the text it lowered. */
export interface UnloweredClass {
  message: string
  /** Offsets in the lowered input (esbuild's output). */
  start: number
  end: number
}

/** The warning for a class that extends a built-in that returns a primitive when called without `new`. */
export const primitiveParentMessage = (name: string): string =>
  `A class that extends ${name} cannot be lowered to ES5: its instances are not ${name} objects on the watch engines, so the methods of ${name} fail on them. Keep a ${name} in a field instead of extending it.`

/** The warning for a class whose parent is a lowered built-in reached through another name. */
export const aliasedParentMessage = (written: string, name: string): string =>
  `A class that extends ${written}, another name for ${name}, does not work after the lowering to ES5. Extend ${name} by its own name.`

/**
 * The warning for a logical assignment to a `super` property, which esbuild
 * bundles as `(_a = super).x || (_a.x = y)`: a `super` that no lowering can
 * read.
 */
export const logicalSuperMessage =
  'A logical assignment to a super property (super.x ||= y) is bundled in a form that fails when it runs. Write it as super.x = super.x || y.'

const COMPOUND: ReadonlyMap<ts.SyntaxKind, ts.BinaryOperator> = new Map([
  [ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.PlusToken],
  [ts.SyntaxKind.MinusEqualsToken, ts.SyntaxKind.MinusToken],
  [ts.SyntaxKind.AsteriskEqualsToken, ts.SyntaxKind.AsteriskToken],
  [ts.SyntaxKind.AsteriskAsteriskEqualsToken, ts.SyntaxKind.AsteriskAsteriskToken],
  [ts.SyntaxKind.SlashEqualsToken, ts.SyntaxKind.SlashToken],
  [ts.SyntaxKind.PercentEqualsToken, ts.SyntaxKind.PercentToken],
  [ts.SyntaxKind.LessThanLessThanEqualsToken, ts.SyntaxKind.LessThanLessThanToken],
  [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken, ts.SyntaxKind.GreaterThanGreaterThanToken],
  [
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  ],
  [ts.SyntaxKind.AmpersandEqualsToken, ts.SyntaxKind.AmpersandToken],
  [ts.SyntaxKind.BarEqualsToken, ts.SyntaxKind.BarToken],
  [ts.SyntaxKind.CaretEqualsToken, ts.SyntaxKind.CaretToken],
])

const LOGICAL: ReadonlyMap<ts.SyntaxKind, ts.BinaryOperator> = new Map([
  [ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.AmpersandAmpersandToken],
  [ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.BarBarToken],
  [ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.QuestionQuestionToken],
])

type SuperAccess = (ts.PropertyAccessExpression | ts.ElementAccessExpression) & {
  expression: ts.SuperExpression
}

const isSuperAccess = (node: ts.Node): node is SuperAccess =>
  (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
  node.expression.kind === ts.SyntaxKind.SuperKeyword

const isStatic = (member: ts.ClassElement): boolean =>
  ts.isClassStaticBlockDeclaration(member) ||
  (ts.canHaveModifiers(member) &&
    (ts.getModifiers(member) ?? []).some(m => m.kind === ts.SyntaxKind.StaticKeyword))

/** Whether `node` reads or writes a `super` property that belongs to the class it is in. */
function hasOwnSuperAccess(node: ts.Node): boolean {
  let found = false
  const visit = (child: ts.Node): void => {
    if (found) return
    if (isSuperAccess(child)) {
      found = true
      return
    }
    // Their `super` belongs to another home object. A function expression
    // inside a member keeps the member's: esbuild moves the body of an async
    // generator method into one.
    if (ts.isClassLike(child)) return
    if (ts.isFunctionLike(child) && ts.isObjectLiteralExpression(child.parent)) return
    ts.forEachChild(child, visit)
  }
  ts.forEachChild(node, visit)
  return found
}

/** Where the transform gets the home object of a `super` access: the class and the kind of member. */
interface Home {
  ref: ts.Identifier
  isStatic: boolean
}

/**
 * The transformer of the lowering stage; see the top of this file. Each class
 * it leaves as it is lands in `unlowered`.
 */
export function classLowering(unlowered: UnloweredClass[]): ts.TransformerFactory<ts.SourceFile> {
  return context => source => {
    const f = context.factory
    const declared = declaredNames(source)
    const aliases = aliasesOf(source)
    const wrapped = new Set(WRAPPED_BUILTINS.filter(name => !declared.has(name)))
    const constructed = new Set(CONSTRUCTED_BUILTINS.filter(name => !declared.has(name)))
    const primitive = new Set(PRIMITIVE_BUILTINS.filter(name => !declared.has(name)))

    /** The built-in that `expression` names through a variable or `globalThis`, if it does. */
    const aliasTarget = (expression: ts.Expression): string | undefined => {
      if (
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        expression.expression.text === 'globalThis' &&
        !declared.has('globalThis')
      ) {
        return expression.name.text
      }
      if (!ts.isIdentifier(expression)) return undefined
      let name = expression.text
      for (let step = 0; step < 8 && aliases.has(name); step++) name = aliases.get(name) as string
      return name === expression.text || declared.has(name) ? undefined : name
    }

    let classes = 0
    /** A name for an anonymous class that no declaration of the bundle has. */
    const className = (): string => {
      let name: string
      do name = `__wearClass${++classes}`
      while (declared.has(name))
      return name
    }

    const report = (message: string, node: ts.Node): void => {
      unlowered.push({ message, start: node.getStart(source), end: node.getEnd() })
    }

    /** The parent expression of a class, wrapped or reported. */
    const lowerHeritage = (expression: ts.Expression): ts.Expression => {
      if (
        ts.isIdentifier(expression) &&
        (wrapped.has(expression.text) || constructed.has(expression.text))
      ) {
        const args: ts.Expression[] = constructed.has(expression.text)
          ? [expression, f.createTrue()]
          : [expression]
        return ts.setTextRange(
          f.createCallExpression(f.createIdentifier(HELPER.builtin), undefined, args),
          expression,
        )
      }
      const target =
        ts.isIdentifier(expression) && !declared.has(expression.text)
          ? (aliasTarget(expression) ?? expression.text)
          : aliasTarget(expression)
      if (target !== undefined && primitive.has(target)) {
        report(primitiveParentMessage(target), expression)
      } else if (target !== undefined && (wrapped.has(target) || constructed.has(target))) {
        report(aliasedParentMessage(expression.getText(source), target), expression)
      }
      return expression
    }

    const homeOf = (home: Home): ts.Expression =>
      f.createCallExpression(
        f.createPropertyAccessExpression(f.createIdentifier('Object'), 'getPrototypeOf'),
        undefined,
        [home.isStatic ? home.ref : f.createPropertyAccessExpression(home.ref, 'prototype')],
      )

    const call = (name: string, args: ts.Expression[], range: ts.Node): ts.Expression =>
      ts.setTextRange(f.createCallExpression(f.createIdentifier(name), undefined, args), range)

    const visitorFor = (home: Home | undefined): ts.Visitor => {
      /** The key of a `super` access, and for a computed key one that reads a temporary. */
      const keyOf = (
        access: SuperAccess,
        once: boolean,
      ): { first: ts.Expression; again: ts.Expression } => {
        if (ts.isPropertyAccessExpression(access)) {
          const key = f.createStringLiteral(access.name.text)
          return { first: key, again: key }
        }
        const key = ts.visitNode(access.argumentExpression, visit) as ts.Expression
        if (!once) return { first: key, again: key }
        const temp = f.createTempVariable(context.hoistVariableDeclaration)
        return { first: f.createAssignment(temp, key), again: temp }
      }
      const get = (home: Home, key: ts.Expression, range: ts.Node): ts.Expression =>
        call(HELPER.get, [homeOf(home), key, f.createThis()], range)
      const set = (home: Home, key: ts.Expression, value: ts.Expression, range: ts.Node) =>
        call(HELPER.set, [homeOf(home), key, value, f.createThis()], range)

      /** A destructuring target: `super` properties become `__wearSuperRef(…).value`. */
      const target = (node: ts.Expression): ts.Expression => {
        if (home && isSuperAccess(node)) {
          const ref = call(
            HELPER.ref,
            [homeOf(home), keyOf(node, false).first, f.createThis()],
            node,
          )
          return ts.setTextRange(f.createPropertyAccessExpression(ref, 'value'), node)
        }
        if (ts.isParenthesizedExpression(node)) {
          return f.updateParenthesizedExpression(node, target(node.expression))
        }
        if (ts.isArrayLiteralExpression(node)) {
          return f.updateArrayLiteralExpression(
            node,
            node.elements.map(element => {
              if (ts.isSpreadElement(element)) {
                return f.updateSpreadElement(element, target(element.expression))
              }
              if (ts.isOmittedExpression(element)) return element
              return withDefault(element)
            }),
          )
        }
        if (ts.isObjectLiteralExpression(node)) {
          return f.updateObjectLiteralExpression(
            node,
            node.properties.map(property => {
              if (ts.isPropertyAssignment(property)) {
                return f.updatePropertyAssignment(
                  property,
                  ts.visitNode(property.name, visit) as ts.PropertyName,
                  withDefault(property.initializer),
                )
              }
              if (ts.isSpreadAssignment(property)) {
                return f.updateSpreadAssignment(property, target(property.expression))
              }
              return ts.visitNode(property, visit) as ts.ObjectLiteralElementLike
            }),
          )
        }
        return ts.visitNode(node, visit) as ts.Expression
      }
      const withDefault = (node: ts.Expression): ts.Expression =>
        ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ? f.updateBinaryExpression(
              node,
              target(node.left),
              node.operatorToken,
              ts.visitNode(node.right, visit) as ts.Expression,
            )
          : target(node)
      const isPattern = (node: ts.Expression): boolean =>
        ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node)

      const visit = (node: ts.Node): ts.VisitResult<ts.Node> => {
        if (ts.isClassLike(node)) return lowerClass(node)
        if (ts.isFunctionLike(node) && ts.isObjectLiteralExpression(node.parent)) {
          // The `super` of an object literal's method is not the class's.
          return home ? ts.visitEachChild(node, visitorFor(undefined), context) : visitPlain(node)
        }
        if (!home) return visitPlain(node)

        // A call keeps its callee: the compiler lowers `super.m()` with the instance.
        if (
          (ts.isCallExpression(node) && isSuperAccess(node.expression)) ||
          (ts.isTaggedTemplateExpression(node) && isSuperAccess(node.tag))
        ) {
          const callee = ts.isCallExpression(node)
            ? node.expression
            : (node as ts.TaggedTemplateExpression).tag
          const kept = ts.isElementAccessExpression(callee)
            ? f.updateElementAccessExpression(
                callee,
                callee.expression,
                ts.visitNode(callee.argumentExpression, visit) as ts.Expression,
              )
            : callee
          return ts.isCallExpression(node)
            ? f.updateCallExpression(
                node,
                kept,
                node.typeArguments,
                ts.visitNodes(node.arguments, visit) as ts.NodeArray<ts.Expression>,
              )
            : f.updateTaggedTemplateExpression(
                node as ts.TaggedTemplateExpression,
                kept,
                undefined,
                ts.visitNode(
                  (node as ts.TaggedTemplateExpression).template,
                  visit,
                ) as ts.TemplateLiteral,
              )
        }
        if (ts.isPropertyAccessExpression(node) && isSuperAccess(node) && node.name.text === '') {
          // esbuild's form of `super.x ||= y`: `(_a = super).x || (_a.x = y)`,
          // a `super` without a property. Lowered as it is, it would leave
          // text that no engine parses; read as the property "" it parses,
          // and fails when it runs.
          report(logicalSuperMessage, node)
          return get(home, f.createStringLiteral(''), node)
        }
        if (isSuperAccess(node)) return get(home, keyOf(node, false).first, node)
        if (ts.isBinaryExpression(node)) {
          const kind = node.operatorToken.kind
          if (kind === ts.SyntaxKind.EqualsToken && isSuperAccess(node.left)) {
            return set(
              home,
              keyOf(node.left, false).first,
              ts.visitNode(node.right, visit) as ts.Expression,
              node,
            )
          }
          if (kind === ts.SyntaxKind.EqualsToken && isPattern(node.left)) {
            return f.updateBinaryExpression(
              node,
              target(node.left),
              node.operatorToken,
              ts.visitNode(node.right, visit) as ts.Expression,
            )
          }
          const compound = COMPOUND.get(kind)
          if (compound !== undefined && isSuperAccess(node.left)) {
            // The key's temporary is set in the key argument, before the read.
            const key = keyOf(node.left, true)
            const value = f.createBinaryExpression(
              get(home, key.again, node.left),
              compound,
              ts.visitNode(node.right, visit) as ts.Expression,
            )
            return set(home, key.first, value, node)
          }
          const logical = LOGICAL.get(kind)
          if (logical !== undefined && isSuperAccess(node.left)) {
            const key = keyOf(node.left, true)
            return f.createBinaryExpression(
              get(home, key.first, node.left),
              logical,
              set(home, key.again, ts.visitNode(node.right, visit) as ts.Expression, node),
            )
          }
        }
        if (
          (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
          (node.operator === ts.SyntaxKind.PlusPlusToken ||
            node.operator === ts.SyntaxKind.MinusMinusToken) &&
          isSuperAccess(node.operand)
        ) {
          const key = keyOf(node.operand, true)
          const next = (value: ts.Expression): ts.Expression =>
            node.operator === ts.SyntaxKind.PlusPlusToken
              ? f.createAdd(value, f.createNumericLiteral(1))
              : f.createSubtract(value, f.createNumericLiteral(1))
          if (ts.isPrefixUnaryExpression(node)) {
            // The key's temporary is set in the key argument, before the read.
            const old = f.createPrefixPlus(get(home, key.again, node.operand))
            return set(home, key.first, next(old), node)
          }
          const before = f.createTempVariable(context.hoistVariableDeclaration)
          return f.createParenthesizedExpression(
            f.createCommaListExpression([
              f.createAssignment(before, f.createPrefixPlus(get(home, key.first, node.operand))),
              set(home, key.again, next(before), node),
              before,
            ]),
          )
        }
        if (
          (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
          !ts.isVariableDeclarationList(node.initializer) &&
          (isSuperAccess(node.initializer) || isPattern(node.initializer))
        ) {
          const initializer = target(node.initializer)
          const expression = ts.visitNode(node.expression, visit) as ts.Expression
          const statement = ts.visitNode(node.statement, visit) as ts.Statement
          return ts.isForOfStatement(node)
            ? f.updateForOfStatement(node, node.awaitModifier, initializer, expression, statement)
            : f.updateForInStatement(node, initializer, expression, statement)
        }
        return ts.visitEachChild(node, visit, context)
      }
      return visit
    }

    const plain = visitorFor(undefined)
    const visitPlain = (node: ts.Node): ts.Node => ts.visitEachChild(node, plain, context)

    /**
     * A class: its parent expression lowered (in the scope around the class),
     * and its members visited with their home object. A class the transform
     * changes nothing in is returned as it was, so the compiler lowers it as
     * it would without the transform. A changed anonymous class expression
     * that is assigned to a variable (`var X = class …`, `X = class …`) is
     * named after the variable, which is the name the engine gives it anyway:
     * without a name the compiler would call its function `class_1`. A class
     * with a `super` property access needs a name to reach its home; one with
     * no variable gets `__wearClass<n>`.
     */
    function lowerClass(node: ts.ClassLikeDeclaration): ts.Node {
      let heritageChanged = false
      const heritage = node.heritageClauses?.map(clause => {
        if (clause.token !== ts.SyntaxKind.ExtendsKeyword || clause.types.length !== 1) {
          return clause
        }
        const original = clause.types[0].expression
        const lowered = lowerHeritage(ts.visitNode(original, plain) as ts.Expression)
        if (lowered === original) return clause
        heritageChanged = true
        return f.updateHeritageClause(clause, [
          f.updateExpressionWithTypeArguments(
            clause.types[0],
            lowered,
            clause.types[0].typeArguments,
          ),
        ])
      })
      const variable = variableNameOf(node)
      let name = node.name
      if (name === undefined && node.members.some(member => hasOwnSuperAccess(member))) {
        name = f.createIdentifier(variable ?? className())
      }
      const members = node.members.map(member => {
        const home = name !== undefined ? { ref: name, isStatic: isStatic(member) } : undefined
        return ts.visitEachChild(member, visitorFor(home), context)
      })
      const membersChanged = members.some((member, index) => member !== node.members[index])
      if (!heritageChanged && !membersChanged && name === node.name) return node
      if (name === undefined && variable !== undefined) name = f.createIdentifier(variable)
      return ts.isClassDeclaration(node)
        ? f.updateClassDeclaration(
            node,
            node.modifiers,
            name,
            node.typeParameters,
            heritage,
            members,
          )
        : f.updateClassExpression(
            node as ts.ClassExpression,
            node.modifiers,
            name,
            node.typeParameters,
            heritage,
            members,
          )
    }

    return ts.visitEachChild(source, plain, context)
  }
}

/**
 * The variable an anonymous class expression is assigned to, whose name the
 * engine gives the class: `var X = class …` or `X = class …`.
 */
function variableNameOf(node: ts.ClassLikeDeclaration): string | undefined {
  if (!ts.isClassExpression(node) || node.name !== undefined) return undefined
  let child: ts.Node = node
  let parent = node.parent
  while (parent !== undefined && ts.isParenthesizedExpression(parent)) {
    child = parent
    parent = parent.parent
  }
  if (
    parent !== undefined &&
    ts.isVariableDeclaration(parent) &&
    parent.initializer === child &&
    ts.isIdentifier(parent.name)
  ) {
    return parent.name.text
  }
  if (
    parent !== undefined &&
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === child &&
    ts.isIdentifier(parent.left)
  ) {
    return parent.left.text
  }
  return undefined
}

/**
 * The variables of the bundle that hold another name (`var B = Error`), by
 * name. A name bound more than once (a variable, a parameter, a function, a
 * class, a catch binding) is left out: which binding an `extends` reaches
 * would need the scopes.
 */
function aliasesOf(source: ts.SourceFile): Map<string, string> {
  const candidates = new Map<string, string>()
  const bindings = new Map<string, number>()
  const count = (name: string): void => {
    bindings.set(name, (bindings.get(name) ?? 0) + 1)
  }
  const bind = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) count(name.text)
    else {
      for (const element of name.elements) {
        if (!ts.isOmittedExpression(element)) bind(element.name)
      }
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      bind(node.name)
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined &&
        ts.isIdentifier(node.initializer)
      ) {
        candidates.set(node.name.text, node.initializer.text)
      }
    } else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node) ||
        ts.isClassExpression(node)) &&
      node.name !== undefined
    ) {
      count(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return new Map([...candidates].filter(([name]) => bindings.get(name) === 1))
}
