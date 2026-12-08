// Driving the probe app (e2e/simulator/probe-app) and reading what it shows
// and what the shell prints.
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot, sleep, waitFor } from '../../lib/env.mjs'

export const probeAppDir = path.join(repoRoot, 'e2e/simulator/probe-app')
export const agentSource = path.join(repoRoot, 'e2e/simulator/agent/SimulatorAgentUITests.swift')

/** Projects made once and shared by the steps that follow. */
export const projects = {}

/** The identifier of the watch app of a project, as `simctl` takes it. */
export const bundleOf = project => `${project.applicationId.toLowerCase()}.watchkitapp`

/** A step that cannot run in this run: the runner records it as skipped. */
export const skipStep = reason => Object.assign(new Error(reason), { skip: reason })

/** Put the agent's test into the project's UI test folder; `wear run` generates the project from it. */
export function installAgent(project) {
  const folder = path.join(project.shellDir, 'UITests')
  fs.mkdirSync(folder, { recursive: true })
  fs.copyFileSync(agentSource, path.join(folder, path.basename(agentSource)))
}

/**
 * End the running copy of an app, wait for its process to go and point the
 * agent at the app with a new object. The test then holds no process, and the
 * launch that follows (`wear dev`, or `simctl launch`) is the one it watches:
 * an object that still holds the process that ended reports "not running"
 * for the one that replaced it.
 */
export async function stopApp(context, bundleId) {
  const { sim, agent } = context
  if (sim.pid(bundleId)) {
    sim.terminate(bundleId)
    await sim.waitForExit(bundleId)
  }
  await agent.target(bundleId, { fresh: true })
}

/**
 * Point the agent at an app that another process launched and wait until the
 * test sees it in the foreground. The test is asked to bring the app to the
 * front only when it does not see it within a few seconds: `activate` on an
 * app the test already sees in front can leave the test reporting "not
 * running" while the process lives, and a launch reads the saved screen and
 * deletes it.
 */
export async function bringToFront(context, bundleId) {
  const { agent } = context
  await agent.target(bundleId)
  // The test sees the app that `simctl` launched; when it does not within a few
  // seconds, it is asked to bring the app to the front. The app is not started
  // again, because a launch reads the saved screen and deletes it.
  const foreground = async () => ((await agent.state()) === 'foreground' ? 'foreground' : '')
  let state = await waitFor(foreground, `${bundleId} in the foreground`, {
    timeout: 8000,
    interval: 1000,
  }).catch(() => '')
  for (let attempt = 0; attempt < 3 && !state; attempt++) {
    await agent.activate().catch(() => undefined)
    state = await waitFor(foreground, `${bundleId} in the foreground`, {
      timeout: 20_000,
      interval: 1000,
    }).catch(() => '')
  }
  if (!state) throw new Error(`${bundleId} is not in the foreground`)
}

/**
 * Start an app of the project and bring it to the front. Its output goes to
 * `<scratch>/logs/<project>.log`, from the position the file has now; the
 * returned `since` is that position.
 */
export async function startApp(context, project, { env } = {}) {
  const { sim } = context
  const bundleId = bundleOf(project)
  const file = logFile(context, project)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const since = logSize(file)
  await stopApp(context, bundleId)
  sim.launch(bundleId, { log: file, env })
  await bringToFront(context, bundleId)
  return { file, since }
}

export const logFile = (context, project) =>
  path.join(context.scratch, 'logs', `${path.basename(project.dir)}.log`)

/** The length of the app's output so far, the position `printed` and `waitForPrinted` start from. */
export const logSize = file => (fs.existsSync(file) ? fs.statSync(file).size : 0)

/** What the app printed from `since` on. */
export function printed(file, since = 0) {
  if (!fs.existsSync(file)) return ''
  return fs.readFileSync(file).subarray(since).toString('utf8')
}

/** The lines of the app's output that an error of the shell or the runtime wrote. */
export function shellErrors(file, since) {
  return printed(file, since)
    .split('\n')
    .filter(line => /^\[wear js error\]|^\[wear\] (?!dev channel)/.test(line))
}

/** Wait for a line of the app's output that matches `pattern`; returns the match. */
export function waitForPrinted(file, since, pattern, description, timeout = 20_000) {
  return waitFor(() => pattern.exec(printed(file, since)), `${description} in the app's output`, {
    timeout,
    interval: 500,
  })
}

/** Bring the probe app to the front, on its list of probes. */
export async function probeHome(context) {
  const { agent } = context
  for (let i = 0; i < 4; i++) {
    const text = await agent.screenText()
    // The rows read "probe <name>"; no probe screen shows that text.
    if (text.includes('probe ')) return
    await agent.back()
    await sleep(1500)
  }
  await agent.activate()
  await agent.waitForText(/probe \w+/, 'the probe list')
}

/** Open one probe screen from the list; `marker` is a line that only that screen shows. */
export async function openProbe(context, name, marker) {
  await probeHome(context)
  await context.agent.tapUntil(`probe ${name}`, marker, `the ${name} screen`, { scroll: 4 })
}

/** A number read from the screen with `pattern` (one capture group). */
export async function readNumber(agent, pattern) {
  const text = await agent.screenText()
  const match = pattern.exec(text)
  if (!match) throw new Error(`${pattern} not on screen: ${text.slice(0, 300)}`)
  return Number(match[1])
}

/** Swipe until the screen text matches `pattern`; `swipeUp` moves toward the end of the list. */
export async function swipeUntil(agent, pattern, direction, description) {
  let text = ''
  const trail = []
  for (let i = 0; i < 16; i++) {
    text = await agent.screenText()
    if (pattern.test(text)) return text
    trail.push(text.replace(/ taps \d+/g, '').slice(0, 70))
    await agent[direction]()
    await sleep(700)
  }
  throw new Error(
    `${description} not in view: ${text.slice(0, 300)}; screens: ${trail.join(' / ')}`,
  )
}
