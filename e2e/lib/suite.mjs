// The step runner: named steps print `ok - <name>` or `not ok - <name>: <reason>`;
// the first failure stops the file, runs the cleanups in reverse order and exits
// non-zero. The process exits explicitly, so no handle can keep it alive.
import { NO_BROWSER_MESSAGE, findBrowser } from './browser.mjs'
import { requireBuilt } from './env.mjs'

/**
 * @param {string} name subject of the file, printed once at the start
 * @param {(suite: Suite) => Promise<void>} body
 */
export async function runSuite(name, body, { browser = true } = {}) {
  if (browser && !findBrowser() && process.env.E2E_SKIP_WITHOUT_BROWSER === '1') {
    console.log(`# ${name}: skipped, no browser found (E2E_SKIP_WITHOUT_BROWSER=1)`)
    process.exit(0)
  }
  const cleanups = []
  const failureHooks = []
  let failed
  let step = 'setup'
  const suite = {
    /** Register work to undo; runs after the last step, in reverse order, even after a failure. */
    cleanup(fn) {
      cleanups.push(fn)
    },
    /** Register an action that runs once when a step fails (for example a screenshot). */
    onFailure(fn) {
      failureHooks.push(fn)
    },
    async step(title, fn) {
      step = title
      const started = Date.now()
      try {
        await fn()
        console.log(`ok - ${title} (${Date.now() - started} ms)`)
      } catch (error) {
        failed = error
        console.log(`not ok - ${title}: ${error instanceof Error ? error.message : String(error)}`)
        throw error
      }
    },
  }
  const stopped = signal => {
    console.log(`not ok - ${step}: interrupted by ${signal}`)
    runCleanups().finally(() => process.exit(130))
  }
  process.once('SIGINT', () => stopped('SIGINT'))
  process.once('SIGTERM', () => stopped('SIGTERM'))
  async function runCleanups() {
    for (const fn of cleanups.splice(0).reverse()) {
      try {
        await fn()
      } catch (error) {
        console.log(`# cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  console.log(`# ${name}`)
  try {
    requireBuilt()
    if (browser && !findBrowser()) throw new Error(NO_BROWSER_MESSAGE)
    await body(suite)
  } catch (error) {
    if (!failed) {
      failed = error
      console.log(`not ok - ${step}: ${error instanceof Error ? error.message : String(error)}`)
    }
    for (const hook of failureHooks) {
      try {
        const note = await hook()
        if (note) console.log(`# ${note}`)
      } catch (hookError) {
        console.log(
          `# failure hook failed: ${hookError instanceof Error ? hookError.message : String(hookError)}`,
        )
      }
    }
  }
  await runCleanups()
  process.exit(failed ? 1 : 0)
}
