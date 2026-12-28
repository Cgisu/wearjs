// Runs the browser checks one file at a time, so only one browser exists at any
// moment, and prints a summary. `node e2e/run.mjs [name ...]` runs the named
// files (`answers`, `breakpoints`, `dev-page`, `device-session`, `docs-site`,
// `embed`, `extension-panel`, `extension-parity`, `input`, `layout`, `motion`,
// `open-request`, `panels`, `picker`, `recording`, `reload`, `replay-debugger`,
// `requests`, `session-files`); with no name it runs all of them.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { NO_BROWSER_MESSAGE, findBrowser } from './lib/browser.mjs'
import { artifactsDir, e2eDir, requireBuilt } from './lib/env.mjs'

if (typeof WebSocket !== 'function') {
  console.error(
    `These checks need Node 22 or newer (global WebSocket); this is Node ${process.versions.node}.`,
  )
  process.exit(1)
}

const SUFFIX = '.e2e.mjs'
const FILE_TIMEOUT_MS = 180_000

const all = fs
  .readdirSync(e2eDir)
  .filter(name => name.endsWith(SUFFIX))
  .sort()
const wanted = process.argv.slice(2)
const files =
  wanted.length === 0
    ? all
    : wanted.map(name => {
        const file = name.endsWith(SUFFIX) ? name : `${name}${SUFFIX}`
        if (!all.includes(path.basename(file))) {
          console.error(
            `No check named "${name}". Available: ${all.map(f => f.slice(0, -SUFFIX.length)).join(', ')}`,
          )
          process.exit(2)
        }
        return path.basename(file)
      })

try {
  requireBuilt()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
if (!findBrowser()) {
  if (process.env.E2E_SKIP_WITHOUT_BROWSER === '1') {
    console.log('Skipped: no browser found (E2E_SKIP_WITHOUT_BROWSER=1).')
    process.exit(0)
  }
  console.error(NO_BROWSER_MESSAGE)
  process.exit(1)
}

// Only the artifacts of this run are kept.
fs.rmSync(artifactsDir, { recursive: true, force: true })

function runFile(file) {
  return new Promise(resolve => {
    const started = Date.now()
    const child = spawn(process.execPath, [path.join(e2eDir, file)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let passed = 0
    let failedSteps = 0
    let pending = ''
    child.stdout.on('data', chunk => {
      process.stdout.write(chunk)
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('ok - ')) passed++
        else if (line.startsWith('not ok - ')) failedSteps++
      }
    })
    // Ctrl+C or a termination request reaches the file, which cleans up before it exits.
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal))
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      console.log(`not ok - ${file}: no result within ${FILE_TIMEOUT_MS / 1000} s, stopping it`)
      child.kill('SIGTERM') // the file's own cleanup runs on SIGTERM
      setTimeout(() => child.kill('SIGKILL'), 15_000).unref() // bound on that cleanup
    }, FILE_TIMEOUT_MS)
    child.on('exit', code => {
      clearTimeout(timer)
      resolve({ file, ok: code === 0 && !timedOut, passed, failedSteps, ms: Date.now() - started })
    })
  })
}

const results = []
for (const file of files) results.push(await runFile(file))

console.log('\n# summary')
for (const r of results) {
  console.log(
    `${r.ok ? 'PASS' : 'FAIL'} ${r.file.slice(0, -SUFFIX.length)}: ${r.passed} step(s) ok${r.failedSteps ? `, ${r.failedSteps} failed` : ''}, ${(r.ms / 1000).toFixed(1)} s`,
  )
}
const failed = results.filter(r => !r.ok)
console.log(
  `${results.length - failed.length}/${results.length} checks passed in ${(results.reduce((t, r) => t + r.ms, 0) / 1000).toFixed(1)} s`,
)
if (failed.length > 0 && fs.existsSync(artifactsDir))
  console.log(`Screenshots of failures: ${artifactsDir}`)
process.exit(failed.length > 0 ? 1 : 0)
