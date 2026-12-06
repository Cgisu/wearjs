// Steps that print `ok - <name>: <evidence>`, `not ok - <name>: <reason>` or
// `skip - <name>: <reason>`. Unlike the browser checks, a failed step does not
// end the run: later steps that do not depend on it still run, and a summary
// table closes the output.

export function createRunner({ only } = {}) {
  const results = []
  const cleanups = []
  return {
    results,
    /** Register work to undo; runs at the end in reverse order, also after a failure. */
    cleanup(fn) {
      cleanups.push(fn)
    },
    /**
     * Run one step. `fn` returns the evidence (a string or a list of strings).
     * `needs` names earlier steps that must have passed.
     */
    async step(name, fn, { needs = [] } = {}) {
      if (only && !only.some(prefix => name.startsWith(prefix))) return
      const missing = needs.filter(n => !results.some(r => r.name === n && r.status === 'ok'))
      if (missing.length > 0) {
        const reason = `needs ${missing.join(', ')}`
        results.push({ name, status: 'skip', detail: reason })
        console.log(`skip - ${name}: ${reason}`)
        return
      }
      const started = Date.now()
      try {
        const evidence = await fn()
        const detail = (Array.isArray(evidence) ? evidence : [evidence]).filter(Boolean).join('; ')
        results.push({ name, status: 'ok', detail, ms: Date.now() - started })
        console.log(`ok - ${name} (${Date.now() - started} ms): ${detail}`)
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        results.push({ name, status: 'fail', detail, ms: Date.now() - started })
        console.log(`not ok - ${name}: ${detail}`)
      }
    },
    /** Record a step that does not apply to this run. */
    skip(name, reason) {
      if (only && !only.some(prefix => name.startsWith(prefix))) return
      results.push({ name, status: 'skip', detail: reason })
      console.log(`skip - ${name}: ${reason}`)
    },
    /** Record a part this check cannot cover, with the reason. */
    notCovered(name, reason) {
      results.push({ name, status: 'not covered', detail: reason })
      console.log(`# not covered - ${name}: ${reason}`)
    },
    async finish() {
      for (const fn of cleanups.splice(0).reverse()) {
        try {
          await fn()
        } catch (error) {
          console.log(`# cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      console.log('\n# summary')
      for (const r of results) console.log(`${r.status.padEnd(11)} ${r.name}`)
      const failed = results.filter(r => r.status === 'fail')
      const passed = results.filter(r => r.status === 'ok')
      console.log(
        `${passed.length} ok, ${failed.length} failed, ${results.length - passed.length - failed.length} skipped or not covered`,
      )
      return failed.length === 0
    },
  }
}
