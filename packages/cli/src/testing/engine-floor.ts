import { ENGINE_FACTS, type EngineName } from '../engine-facts'

/**
 * A script that removes from a context the globals `engine` lacks
 * (`ENGINE_FACTS`), so that a run on Node fails where the watch engine would.
 */
export function engineFloorScript(engine: EngineName): string {
  const missing = ENGINE_FACTS.filter(fact => fact.missing.includes(engine)).map(fact => fact.name)
  return `for (const name of ${JSON.stringify(missing)}) delete globalThis[name]\n`
}
