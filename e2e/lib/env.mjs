// Paths, build checks and small process helpers shared by the checks.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const e2eDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const repoRoot = path.resolve(e2eDir, '..')
export const artifactsDir = path.join(e2eDir, '.artifacts')
export const cliBin = path.join(repoRoot, 'packages/cli/bin/wear.js')

/** Files that exist only after `pnpm build`; the checks run against built output. */
const BUILT = [
  'packages/core/dist/index.js',
  'packages/wearx/dist/index.js',
  'packages/ui/dist/index.js',
  'packages/preview/dist/index.js',
  'packages/devtools/dist/devtools.js',
  'packages/devtools/dist/devtools.css',
  'packages/cli/dist/index.js',
  'packages/plugins/haptics/dist/index.js',
  'packages/plugins/storage/dist/index.js',
  'packages/chrome-extension/dist/panel.html',
  'packages/chrome-extension/dist/panel.js',
  'packages/chrome-extension/dist/inspector.js',
  'packages/chrome-extension/dist/manifest.json',
]

/** Throw with the fix when the workspace packages have not been built. */
export function requireBuilt() {
  const missing = BUILT.filter(file => !fs.existsSync(path.join(repoRoot, file)))
  if (missing.length > 0) {
    throw new Error(
      `The packages are not built (missing: ${missing.join(', ')}). Run \`pnpm build\` first.`,
    )
  }
}

/** A port that was free a moment ago, chosen by the OS. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Poll `fn` until it returns a truthy value. The failure message names what was
 * awaited and the last value (or error) seen. Polling is the only waiting the
 * checks do; there are no fixed sleeps.
 */
export async function waitFor(fn, description, { timeout = 15000, interval = 100 } = {}) {
  const deadline = Date.now() + timeout
  let last
  for (;;) {
    try {
      const value = await fn()
      if (value) return value
      last = value
    } catch (error) {
      last = error
    }
    if (Date.now() >= deadline) break
    await sleep(interval)
  }
  const seen = last instanceof Error ? `error: ${last.message}` : JSON.stringify(last)
  throw new Error(
    `timed out after ${timeout} ms waiting for ${description}; last value: ${String(seen).slice(0, 300)}`,
  )
}
