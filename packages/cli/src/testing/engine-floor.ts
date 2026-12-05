import { ENGINE_FACTS, type EngineName } from '../engine-facts'

/**
 * A script that removes from a context what `engine` lacks (`ENGINE_FACTS`):
 * the globals, the statics (`Promise.any`) and the prototype methods
 * (`findLast`) the probes found missing there, so that a run on Node fails
 * where the watch engine would. What the language does not let a script
 * delete stays: `Symbol.asyncIterator` is not configurable. Syntax an engine
 * refuses when it parses a script (regular-expression flags and groups)
 * cannot be removed either; the build check of the bundle reports it.
 */
export function engineFloorScript(engine: EngineName): string {
  const facts = ENGINE_FACTS.filter(fact => fact.missing.includes(engine))
  const globals = facts.filter(fact => fact.kind === 'global').map(fact => fact.name)
  const statics = facts.filter(fact => fact.kind === 'static').map(fact => fact.name.split('.'))
  const methods = facts.filter(fact => fact.kind === 'method').map(fact => fact.name)
  return `;(function (global) {
  var globals = ${JSON.stringify(globals)}
  var statics = ${JSON.stringify(statics)}
  var methods = ${JSON.stringify(methods)}
  for (var i = 0; i < globals.length; i++) delete global[globals[i]]
  for (var j = 0; j < statics.length; j++) {
    var owner = global[statics[j][0]]
    if (owner) delete owner[statics[j][1]]
  }
  var typed = typeof Int8Array === 'function' ? Object.getPrototypeOf(Int8Array.prototype) : null
  var prototypes = [Array.prototype, String.prototype, Object.prototype, Function.prototype, Promise.prototype, typed]
  for (var k = 0; k < methods.length; k++) {
    for (var p = 0; p < prototypes.length; p++) {
      if (prototypes[p] && Object.prototype.hasOwnProperty.call(prototypes[p], methods[k])) {
        delete prototypes[p][methods[k]]
      }
    }
  }
})(globalThis)
`
}
