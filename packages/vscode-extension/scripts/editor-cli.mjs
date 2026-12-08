// The CLI command of the editor check (`wearjs.cliCommand` of its project):
// runs `node <wear.js> <args…>` and keeps what it prints in a file of the log
// folder, so the check can read the output of a task, which the editor API
// does not expose. Output, exit status and signals pass through unchanged.
//
// Usage: node editor-cli.mjs <wear.js> <log folder> <args…>
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [cliBin, logDir, ...args] = process.argv.slice(2)
const child = spawn(process.execPath, [cliBin, ...args], {
  stdio: ['inherit', 'pipe', 'pipe'],
})
const logFile = path.join(logDir, `${Date.now()}-${process.pid}.log`)
// The first line says what ran: the arguments and both process ids.
fs.writeFileSync(logFile, `${JSON.stringify({ args, pid: process.pid, child: child.pid })}\n`)
const keep = (stream, target) =>
  stream.on('data', chunk => {
    fs.appendFileSync(logFile, chunk)
    target.write(chunk)
  })
keep(child.stdout, process.stdout)
keep(child.stderr, process.stderr)
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(signal, () => child.kill(signal))
}
child.on('error', error => {
  fs.appendFileSync(logFile, `\n[error ${error.message}]\n`)
  process.exitCode = 1
})
child.on('close', (code, signal) => {
  fs.appendFileSync(logFile, `\n[exit ${code ?? signal}]\n`)
  process.exitCode = code ?? 1
})
