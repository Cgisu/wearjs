// The editor check: starts Visual Studio Code with the built extension in an
// Extension Development Host (@vscode/test-electron), opens a project made by
// `wear init` in a temporary folder, and runs test/editor/suite.ts inside the
// editor, which executes the extension's commands and checks what they do.
//
// Usage: pnpm --filter wearjs-vscode test:editor   (after `pnpm build`)
//
// With a Wear OS emulator running, the last step adds the wearos platform to
// the project, opens the preview on the emulator and records its session
// from the editor; the check starts no emulator itself, and without one that
// step is skipped and says so. The first build of that project creates the
// Gradle wrapper with the system Gradle; WEAR_EDITOR_GRADLE_WRAPPER names a
// folder with `gradlew` and `gradle/wrapper/gradle-wrapper.jar` to use instead.
//
// The editor that runs is the installed one: WEAR_EDITOR_PATH, else
// /Applications/Visual Studio Code.app on macOS. The editor is not downloaded; without
// an installed editor the check fails with a message. The editor gets its own
// user data and extensions folders, so an editor that is open meanwhile is
// not touched. It also gets a debugging port on the loopback address, which
// the suite uses to drive the dev page inside the preview panel's frame.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import testElectron from '@vscode/test-electron'
import { FAULT, storeRecording } from '../../../e2e/lib/recording.mjs'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(packageDir, '..', '..')
const cliBin = path.join(repoRoot, 'packages/cli/bin/wear.js')
const editorCli = path.join(packageDir, 'scripts', 'editor-cli.mjs')
// A plugin of the app with a development fallback, and a global the check
// calls in the framed page to make one call and read how it settled: `ok`,
// or the code of its failure.
const APP_PLUGIN = `
import { registerPlugin } from '@wearjs/core'
const Greeter = registerPlugin('Greeter', { dev: { greet: async () => 'hello' } })
globalThis.__wearCheckGreet = () =>
  Greeter.greet().then(() => 'ok', error => String(error && error.code))
`
/**
 * The whole run, editor start and end included. With a Wear OS emulator
 * running, the last step builds the app for it with Gradle, which takes
 * minutes the first time.
 */
const RUN_LIMIT_MS = 30 * 60_000

const fail = message => {
  console.error(`not ok - ${message}`)
  process.exit(1)
}

const editorPath = (() => {
  if (process.env.WEAR_EDITOR_PATH) return process.env.WEAR_EDITOR_PATH
  if (process.platform === 'darwin')
    return '/Applications/Visual Studio Code.app/Contents/MacOS/Code'
  return undefined
})()
if (!editorPath || !fs.existsSync(editorPath)) {
  fail(
    `no installed Visual Studio Code${editorPath ? ` at ${editorPath}` : ''}. Set WEAR_EDITOR_PATH to its executable.`,
  )
}
const built = [
  path.join(packageDir, 'dist/extension.js'),
  path.join(repoRoot, 'packages/cli/dist/index.js'),
  path.join(repoRoot, 'packages/ui/dist/index.js'),
]
if (built.some(file => !fs.existsSync(file))) {
  fail('the packages are not built. Run `pnpm build` first.')
}
for (const value of [process.execPath, editorCli, cliBin]) {
  if (/\s/.test(value)) fail(`the path ${value} contains a space, which the CLI setting splits`)
}

// The suite runs inside the editor as CommonJS, with `vscode` from the editor.
// It is written inside the package, so it gets the extension's `vscode` API.
const suiteFile = path.join(
  packageDir,
  'node_modules',
  '.cache',
  'wearjs-vscode',
  'editor',
  'suite.js',
)
await build({
  entryPoints: [path.join(packageDir, 'test', 'editor', 'suite.ts')],
  outfile: suiteFile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  logLevel: 'warning',
})

// A short folder: the editor's IPC socket lives under the user data folder.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-editor-')))
const projectDir = path.join(tmp, 'project')
const logDir = path.join(tmp, 'cli')
const userDir = path.join(tmp, 'user')
fs.mkdirSync(projectDir)
fs.mkdirSync(logDir)
fs.mkdirSync(path.join(userDir, 'User'), { recursive: true })

// Where the check's stubbed save dialog puts session files.
const saveDir = path.join(tmp, 'saved')
fs.mkdirSync(saveDir)
// A free loopback port for this editor instance's debugging endpoint: the
// suite reaches the dev page inside the preview panel's frame through it.
const debugPort = await new Promise((resolve, reject) => {
  const server = net.createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

const resultsFile = path.join(tmp, 'results.txt')
const editorLog = path.join(tmp, 'editor.log')
const printResults = () => {
  if (fs.existsSync(resultsFile)) process.stdout.write(fs.readFileSync(resultsFile, 'utf8'))
}
/** The end of what the editor printed, for a failure. */
const printEditorLog = () => {
  if (!fs.existsSync(editorLog)) return
  const tail = fs.readFileSync(editorLog, 'utf8').trimEnd().split('\n').slice(-60)
  console.error(`# the last lines the editor printed:\n${tail.join('\n')}`)
}
const cleanup = () => {
  // Only the processes of this run carry its folder in their arguments.
  try {
    execFileSync('pkill', ['-f', tmp], { stdio: 'ignore' })
  } catch {
    // None left.
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}
const watchdog = setTimeout(() => {
  printResults()
  console.error(`not ok - the editor check did not end within ${RUN_LIMIT_MS / 60_000} minutes`)
  cleanup()
  process.exit(1)
}, RUN_LIMIT_MS)

let fixture
try {
  // The project: `wear init`, the workspace packages linked in, a timer that
  // throws (so a recording has an entry flagged error), a plugin of the app
  // (so the Bridge panel's answer form has a plugin to answer), and one
  // recording.
  execFileSync(process.execPath, [cliBin, 'init', 'Editor Check', 'dev.wearjs.editorcheck'], {
    cwd: projectDir,
    stdio: 'ignore',
  })
  const scope = path.join(projectDir, 'node_modules', '@wearjs')
  fs.mkdirSync(scope, { recursive: true })
  for (const name of ['core', 'wearx', 'ui']) {
    fs.symlinkSync(path.join(repoRoot, 'packages', name), path.join(scope, name), 'dir')
  }
  fs.appendFileSync(path.join(projectDir, 'app', 'app.js'), FAULT)
  const recording = storeRecording(projectDir)
  // After the recording: the replay steps run the script stored with it, as
  // it was recorded, and a replay with this plugin in it reports a difference.
  fs.appendFileSync(path.join(projectDir, 'app', 'app.js'), APP_PLUGIN)

  // Two session files: one the inspector opens, one of a version it refuses.
  const events = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'packages/devtools/fixtures/demo-session.json'), 'utf8'),
  )
  const session = version => ({
    format: 'wearjs-session',
    version,
    name: 'Editor check',
    savedAt: new Date().toISOString(),
    appData: 'removed',
    events,
    frames: [],
  })
  const sessionFile = path.join(tmp, 'check.wear-session.json')
  const oldSessionFile = path.join(tmp, 'old.wear-session.json')
  fs.writeFileSync(sessionFile, JSON.stringify(session(1)))
  fs.writeFileSync(oldSessionFile, JSON.stringify(session(2)))

  fs.mkdirSync(path.join(projectDir, '.vscode'))
  fs.writeFileSync(
    path.join(projectDir, '.vscode', 'settings.json'),
    JSON.stringify(
      { 'wearjs.cliCommand': [process.execPath, editorCli, cliBin, logDir].join(' ') },
      null,
      2,
    ),
  )
  // An editor that reaches no network and opens nothing by itself.
  fs.writeFileSync(
    path.join(userDir, 'User', 'settings.json'),
    JSON.stringify(
      {
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'extensions.autoCheckUpdates': false,
        'extensions.autoUpdate': false,
        'workbench.startupEditor': 'none',
        'workbench.enableExperiments': false,
        'git.enabled': false,
        'npm.autoDetect': 'off',
        'typescript.disableAutomaticTypeAcquisition': true,
        'security.workspace.trust.enabled': false,
      },
      null,
      2,
    ),
  )
  fixture = path.join(tmp, 'fixture.json')
  fs.writeFileSync(
    fixture,
    JSON.stringify({
      projectDir,
      recording,
      sessionFile,
      oldSessionFile,
      logDir,
      node: process.execPath,
      cliBin,
      debugPort,
      saveDir,
      // Gradle wrapper scripts for the Wear OS step, so its first build runs
      // no system Gradle: a folder with `gradlew` and `gradle/wrapper/`.
      ...(process.env.WEAR_EDITOR_GRADLE_WRAPPER
        ? { gradleWrapper: path.resolve(process.env.WEAR_EDITOR_GRADLE_WRAPPER) }
        : {}),
    }),
  )
} catch (error) {
  clearTimeout(watchdog)
  cleanup()
  fail(`the project could not be prepared: ${error instanceof Error ? error.message : error}`)
}

// The editor must not take this process for one of its own.
for (const name of Object.keys(process.env)) {
  if (name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('VSCODE_')) delete process.env[name]
}

const editorOutput = fs.createWriteStream(editorLog)
let failure
try {
  await testElectron.runTests({
    stdout: editorOutput,
    stderr: editorOutput,
    vscodeExecutablePath: editorPath,
    extensionDevelopmentPath: packageDir,
    extensionTestsPath: suiteFile,
    extensionTestsEnv: { WEAR_EDITOR_FIXTURE: fixture },
    launchArgs: [
      projectDir,
      `--user-data-dir=${userDir}`,
      `--extensions-dir=${path.join(tmp, 'extensions')}`,
      // Installed extensions stay off; the editor's built-in ones (its
      // JavaScript debugger among them) stay on.
      '--disable-extensions',
      // This instance only, on the loopback address (the switch's default).
      `--remote-debugging-port=${debugPort}`,
    ],
  })
} catch (error) {
  failure = error instanceof Error ? error.message : String(error)
}
clearTimeout(watchdog)
printResults()
const results = fs.existsSync(resultsFile) ? fs.readFileSync(resultsFile, 'utf8') : ''
if (!failure && (!/^ok - /m.test(results) || /^not ok - /m.test(results))) {
  failure = 'the suite did not run in the editor, or a step failed'
}
if (failure) {
  console.error(`not ok - ${failure}`)
  printEditorLog()
}
await new Promise(resolve => editorOutput.end(resolve))
cleanup()
process.exit(failure ? 1 : 0)
