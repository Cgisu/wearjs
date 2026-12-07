// Scratch projects made by `wear init`, with the workspace packages linked,
// and the CLI run in them.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { cliBin, repoRoot, sleep, waitFor } from '../../lib/env.mjs'

/** Every workspace package a project may import, by the name it resolves. */
const LINKS = {
  core: 'packages/core',
  wearx: 'packages/wearx',
  ui: 'packages/ui',
  testing: 'packages/testing',
  ...Object.fromEntries(
    fs
      .readdirSync(path.join(repoRoot, 'packages/plugins'))
      .map(name => [`plugin-${name}`, `packages/plugins/${name}`]),
  ),
}

export const probeAppDir = path.join(repoRoot, 'e2e/emulator/probe-app')

/** The shell folder of a platform in a project. */
const SHELL_DIRS = { wearos: 'platforms/wearos', watchos: 'platforms/watchos' }

/** Run the CLI in `dir`; throws with the end of its output when it fails. */
export function wear(dir, args, { timeout = 900_000, env } = {}) {
  const result = spawnSync(process.execPath, [cliBin, ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...env },
    maxBuffer: 64 << 20,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`wear ${args.join(' ')} exited ${result.status}:\n${output.slice(-2000)}`)
  }
  return output
}

/**
 * `wear init` in `<scratch>/<name>`, the workspace packages linked into its
 * node_modules, and, for the probe, the probe app and its configuration
 * copied over the starter.
 */
export function createProject(
  scratch,
  name,
  {
    appName,
    appId,
    probe = false,
    example,
    reuse = false,
    platform = 'wearos',
    source,
    engine = DEFAULT_ENGINE,
  } = {},
) {
  const dir = path.join(scratch, name)
  if (reuse && fs.existsSync(path.join(dir, SHELL_DIRS[platform]))) {
    listPlugins(dir)
    if (probe) copyProbe(dir, probe, engine)
    setEngine(dir, engine)
    return { ...describe(dir, platform), reused: true }
  }
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  wear(dir, ['init', appName, appId])
  const scope = path.join(dir, 'node_modules', '@wearjs')
  fs.mkdirSync(scope, { recursive: true })
  for (const [link, from] of Object.entries(LINKS)) {
    fs.symlinkSync(path.join(repoRoot, from), path.join(scope, link), 'dir')
  }
  listPlugins(dir)
  if (probe) copyProbe(dir, probe, engine)
  if (example) copyExample(dir, example)
  if (source) fs.copyFileSync(source, path.join(dir, 'app/app.js'))
  setEngine(dir, engine)
  return describe(dir, platform)
}

/** The engine of the Wear OS shell when the check is not told another: the default of `wearos.engine`. */
export const DEFAULT_ENGINE = 'quickjs'

/** The engines `--engine` accepts. */
export const ENGINES = ['quickjs', 'rhino']

/**
 * The engine of the Wear OS shell in the project's configuration. The default
 * engine is left to the default of `wearos.engine`, so the check covers a
 * project that sets nothing; `rhino` is written.
 */
function setEngine(dir, engine) {
  const file = path.join(dir, 'wear.config.json')
  const config = JSON.parse(fs.readFileSync(file, 'utf8'))
  const wearos = { ...config.wearos }
  if (engine === DEFAULT_ENGINE) delete wearos.engine
  else wearos.engine = engine
  if (Object.keys(wearos).length > 0) config.wearos = wearos
  else delete config.wearos
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
}

/** An app of `examples/` in place of the starter: its sources and its configuration. */
function copyExample(dir, example) {
  const from = path.join(repoRoot, 'examples', example)
  fs.rmSync(path.join(dir, 'app'), { recursive: true, force: true })
  fs.cpSync(path.join(from, 'app'), path.join(dir, 'app'), { recursive: true })
  const config = JSON.parse(fs.readFileSync(path.join(from, 'wear.config.json'), 'utf8'))
  delete config.$schema
  fs.writeFileSync(path.join(dir, 'wear.config.json'), `${JSON.stringify(config, null, 2)}\n`)
}

/**
 * The linked plugin packages as dependencies in the project's package.json,
 * as an app that uses them lists them: `wear sync` reads a plugin's native
 * code from the packages among the dependencies.
 */
function listPlugins(dir) {
  const file = path.join(dir, 'package.json')
  const manifest = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { name: path.basename(dir), private: true }
  for (const [link, from] of Object.entries(LINKS)) {
    if (!link.startsWith('plugin-')) continue
    const own = JSON.parse(fs.readFileSync(path.join(repoRoot, from, 'package.json'), 'utf8'))
    manifest.dependencies = { ...manifest.dependencies, [own.name]: own.version }
  }
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
}

/**
 * The probe app and its configuration copied over the starter. `probe` is
 * `true` for the emulator's probe, which also gets the engine facts of the
 * conformance set for `engine`, that its engine screen compares with (with a
 * last entry that names the engine), or the folder of another probe app.
 */
function copyProbe(dir, probe, engine) {
  const from = probe === true ? probeAppDir : probe
  fs.copyFileSync(path.join(from, 'wear.config.json'), path.join(dir, 'wear.config.json'))
  fs.copyFileSync(path.join(from, 'app/app.js'), path.join(dir, 'app/app.js'))
  if (probe === true) {
    const facts = JSON.parse(
      fs.readFileSync(
        path.join(repoRoot, `packages/cli/conformance/expected/facts.${engine}.json`),
        'utf8',
      ),
    )
    fs.writeFileSync(
      path.join(dir, 'app/engine-facts.json'),
      `${JSON.stringify([...facts, { engine }], null, 2)}\n`,
    )
  }
}

function describe(dir, platform) {
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8'))
  return {
    dir,
    applicationId: config.appId,
    shellDir: path.join(dir, SHELL_DIRS[platform]),
    appFile: path.join(dir, 'app/app.js'),
  }
}

/** `gradle <tasks>` in the project's shell, with `ANDROID_SERIAL` set for connected tasks. */
export function gradle(project, tasks, serial) {
  const wrapper = path.join(project.shellDir, 'gradlew')
  const command = fs.existsSync(wrapper) ? wrapper : 'gradle'
  const result = spawnSync(command, [...tasks, '--console=plain'], {
    cwd: project.shellDir,
    encoding: 'utf8',
    env: { ...process.env, ANDROID_SERIAL: serial },
    timeout: 1_200_000,
    maxBuffer: 64 << 20,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0)
    throw new Error(`gradle ${tasks.join(' ')} failed:\n${output.slice(-3000)}`)
  return output
}

/** `wear dev --target <target>` in the project, reading what it prints. */
/**
 * Dim the screen of the app a `wear dev --embed` session runs, or turn it on
 * again, as the inspector's Dim does: the development channel's `display`
 * instruction, posted with the tools token to the one device session the
 * server lists. Returns the session id.
 */
export async function sendDisplay(dev, state) {
  const line = /^tools: (http:\/\/127\.0\.0\.1:\d+) (\S+)$/m.exec(dev.output)
  if (!line) throw new Error('wear dev printed no tools line: run it with --embed')
  const [, base, token] = line
  const controller = new AbortController()
  let id
  try {
    const stream = await fetch(`${base}/__wear/events?token=${token}`, {
      signal: controller.signal,
    })
    const reader = stream.body.getReader()
    let text = ''
    const deadline = Date.now() + 15_000
    while (id === undefined && Date.now() < deadline) {
      const { value, done } = await reader.read()
      if (done) break
      text += Buffer.from(value).toString('utf8')
      for (const match of text.matchAll(/^data: (.*)$/gm)) {
        try {
          const data = JSON.parse(match[1])
          if (data.type === 'sessions' && data.sessions.length > 0) id = data.sessions[0].id
        } catch {
          // A line still arriving.
        }
      }
    }
  } finally {
    controller.abort()
  }
  if (id === undefined) throw new Error('the dev server lists no device session')
  const sent = await fetch(
    `${base}/__wear/sessions/commands?session=${encodeURIComponent(id)}&token=${token}`,
    {
      method: 'POST',
      // The server takes a tools command only with the Origin of its own page.
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ channel: 'display', state }),
    },
  )
  if (sent.status !== 204) throw new Error(`the display instruction was refused: ${sent.status}`)
  return id
}

export async function startDevTarget(project, args = [], target = 'wearos') {
  const child = spawn(
    process.execPath,
    [cliBin, 'dev', '--port', '0', '--target', target, ...args],
    {
      cwd: project.dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let output = ''
  child.stdout.on('data', chunk => (output += chunk))
  child.stderr.on('data', chunk => (output += chunk))
  let exited
  child.once('exit', (code, signal) => (exited = { code, signal }))
  const stop = async () => {
    if (exited) return
    child.kill('SIGINT')
    const ended = await Promise.race([
      new Promise(resolve => child.once('exit', () => resolve(true))),
      sleep(10_000).then(() => false),
    ])
    if (!ended) child.kill('SIGKILL')
  }
  return {
    get output() {
      return output
    },
    get exited() {
      return exited
    },
    waitForOutput: (pattern, description, timeout = 30_000) =>
      waitFor(
        () => {
          if (exited)
            throw new Error(`wear dev exited (${JSON.stringify(exited)}):\n${output.slice(-1500)}`)
          return new RegExp(pattern, 'm').exec(output)
        },
        description,
        { timeout },
      ),
    stop,
  }
}
