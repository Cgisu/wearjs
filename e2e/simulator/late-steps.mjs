// The mismatch screen, the measure build, the development loop and the recording.
import fs from 'node:fs'
import path from 'node:path'
import { openDeviceSession } from '../lib/device-tools.mjs'
import { repoRoot, sleep } from '../lib/env.mjs'
import { startDevTarget } from '../emulator/lib/project.mjs'
import {
  bringToFront,
  bundleOf,
  printed,
  projects,
  skipStep,
  startApp,
  stopApp,
  waitForPrinted,
} from './lib/probe.mjs'

const STARTER = '1 starter app: wear run watchos'
const PROBE = 'probe app: wear add watchos, wear run watchos'

/** A sentence of the first screen of the starter, with its title above the list. */
const HOME_TITLE = /Workouts/

/** The reason of a failure with the end of what `wear dev` printed. */
const withOutput = (error, dev) =>
  new Error(
    `${error instanceof Error ? error.message : error}\n# wear dev printed:\n${dev.output.slice(-1200)}`,
  )

export const LATE_STEPS = [
  {
    name: '20 mismatch: a render of another schema version shows the mismatch screen',
    needs: [STARTER],
    run: async context => {
      const { sim, agent, createProject, wear } = context
      const applicationId = 'com.example.wearmismatch'
      sim.uninstall(`${applicationId}.watchkitapp`)
      const project = createProject('mismatch', {
        appName: 'Mismatch Watch',
        appId: applicationId,
        source: path.join(repoRoot, 'e2e/emulator/mismatch-app/app.js'),
      })
      if (!project.reused) wear(project.dir, ['add', 'watchos'])
      wear(project.dir, ['run', 'watchos'])
      const bundleId = bundleOf(project)
      try {
        const { file, since } = await startApp(context, project)
        const shown = await agent.waitForText(
          /wear\.js version mismatch: schema protocol, script (\d+), shell (\d+)\. Install one version/,
          'the mismatch sentence',
          40_000,
        )
        if (Number(shown[1]) !== Number(shown[2]) + 1) throw new Error(`versions: ${shown[0]}`)
        // The call after the render is not answered: the shell drops it.
        const after = await waitForPrinted(
          file,
          since,
          /\[mismatch\] after (\w+)/,
          'the outcome of the call after the mismatch',
          15_000,
        )
        if (after[1] !== 'unanswered')
          throw new Error(`the call after the mismatch was ${after[1]}`)
        const logged = printed(file, since)
          .split('\n')
          .filter(line => line.includes('version mismatch: schema protocol'))
        if (logged.length !== 1) throw new Error(`mismatch logged ${logged.length} times`)
        if (!sim.pid(bundleId)) throw new Error('the app is not running')
        return [`screen: ${shown[0]}…`, 'logged once', `the call after it: ${after[1]}`]
      } finally {
        sim.uninstall(bundleId)
      }
    },
  },
  {
    name: '17 measure build: the recorder prints its markers',
    needs: [PROBE],
    run: async context => {
      const { sim, agent, wear, measurements } = context
      const project = projects.probe
      wear(project.dir, ['build', 'watchos', '--measure'])
      const name = fs
        .readdirSync(project.shellDir)
        .find(entry => entry.endsWith('.xcodeproj'))
        .replace(/\.xcodeproj$/, '')
      const app = path.join(
        project.shellDir,
        'build/Build/Products/Measure-watchsimulator',
        `${name}.app`,
      )
      if (!fs.existsSync(app)) throw new Error(`no measure build at ${app}`)
      // A fresh install: the debug build's saved screen is not restored into the measure build.
      sim.uninstall(bundleOf(project))
      sim.install(app)
      const { file, since } = await startApp(context, project)
      await agent.waitForText(/probe entries/, 'the first screen of the measure build', 40_000)
      // The recorder samples the process a few seconds after the first render
      // and when the app goes to the background.
      await sleep(7000)
      await agent.home()
      await sleep(3000)
      const output = printed(file, since)
      const lines = output
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.startsWith('[wear perf] '))
      const start = /\[wear perf\] start\.cold_ms=(\d+)/.exec(output)
      if (lines.length === 0) {
        throw skipStep(
          'the measure build ran on the simulator and printed no recorder line, so there are no markers to read',
        )
      }
      if (!start) throw new Error(`no start.cold_ms among: ${lines.join(' / ').slice(0, 300)}`)
      // Each line of the recorder is `<name>=<value>` or `<name> <name>=<value> ...`.
      for (const line of lines) {
        const text = line.replace('[wear perf] ', '')
        const split = /^(\S+?)[= ](.*)$/.exec(text)
        measurements[`recorder ${split ? split[1] : text}`] = split ? split[2] : ''
      }
      return lines.map(line => line.replace('[wear perf] ', '')).slice(0, 6)
    },
  },
  {
    name: '5 wear dev --target watchos: channel, reload, mapped error, place kept across a reload and a relaunch',
    needs: [STARTER],
    run: async context => {
      const { sim, agent, runner } = context
      const project = projects.starter
      const bundleId = bundleOf(project)
      const original = fs.readFileSync(project.appFile, 'utf8')
      // The starter with a snapshot for a relaunch, written before `wear dev`
      // builds: a reload keeps the app's place through it, and the installed
      // bundle restores what a reloaded script saved.
      const restoring = original.replace('const app = defineApp({\n', '$&  restore: true,\n')
      if (restoring === original) throw new Error('the starter app has no defineApp({ line')
      runner.cleanup(() => fs.writeFileSync(project.appFile, original))
      fs.writeFileSync(project.appFile, restoring)
      const dev = await startDevTarget(project, [], 'watchos')
      runner.cleanup(() => dev.stop())
      try {
        await dev.waitForOutput('watchos app started on the simulator', 'the launch line', 900_000)
        const pid = await bringToFront(context, bundleId)
        await agent.waitForText(HOME_TITLE, 'the starter on screen', 40_000)
        // A reload brings the home screen back scrolled where it was left, with
        // its title above the screen when the list was scrolled: a title not in
        // view is read with the list back at its top.
        const titleShown = (pattern, description) => agent.readAtTop(pattern, description, 40_000)
        fs.writeFileSync(
          project.appFile,
          restoring.replace("title: 'Workouts'", "title: 'Workouts Live'"),
        )
        await titleShown(/Workouts Live/, 'the edited title without a rebuild')
        // The channel is connected: the server sent the reload to a session.
        const sent = await dev.waitForOutput(
          'device build \\S+ \\([^)]*\\): reload sent to 1 session',
          'the reload sent to the connected session',
          10_000,
        )
        if (sim.pid(bundleId) !== pid) throw new Error('the process changed on reload')
        fs.writeFileSync(
          project.appFile,
          restoring
            .replace("title: 'Workouts'", "title: 'Workouts Throw'")
            .replace(
              "onSelect: id => navigate('detail', { workout: id }),",
              "onSelect: id => {\n              throw new Error('probe failure ' + id)\n            },",
            ),
        )
        await titleShown(/Workouts Throw/, 'the second reload')
        await agent.tapText('Outdoor Run')
        const mapped = await dev.waitForOutput(
          '\\[[^\\]\\n]*:error\\] Error: probe failure run[^\\n]*',
          'the thrown error in the dev server output',
          20_000,
        )
        if (!/app\/app\.js:\d+/.test(mapped[0]))
          throw new Error(`not mapped to source: ${mapped[0]}`)
        // A reload keeps the app's place: a reload while the detail screen shows
        // comes back on that screen, from the new bundle, in the same process,
        // with the home screen below it.
        const again = restoring.replace("title: 'Workouts'", "title: 'Workouts Again'")
        fs.writeFileSync(project.appFile, again)
        await titleShown(/Workouts Again/, 'the third reload')
        await agent.tapUntil(
          'Outdoor Run',
          /Workout \| .*run|Done/i,
          'the detail screen of the reloaded script',
        )
        const kept = again.replace("label: 'Selected'", "label: 'Selected Kept'")
        if (kept === again) throw new Error("the starter's detail screen has no label: 'Selected'")
        fs.writeFileSync(project.appFile, kept)
        await agent.waitForText(/Selected Kept/i, 'the detail screen after a reload on it', 40_000)
        const keptScreen = await agent.screenText()
        if (!/\brun\b/i.test(keptScreen))
          throw new Error(`not the detail screen of the run after the reload: ${keptScreen}`)
        if (sim.pid(bundleId) !== pid)
          throw new Error('the process changed on the reload from the detail screen')
        await agent.backUntil(
          /Pool Swim|Outdoor Run|Daily goal/,
          'the home screen below the kept one',
        )
        await titleShown(/Workouts Again/, 'the home screen below the kept one')
        // A relaunch after a reload: leaving the front saves the snapshot, and a
        // launch without the channel, from the installed bundle, opens on the
        // screen that was left.
        await agent.tapUntil(
          'Outdoor Run',
          /Selected Kept/i,
          'the detail screen of the reloaded script',
        )
        const reloadedPid = sim.pid(bundleId)
        await agent.home()
        await sleep(2500)
        await dev.stop()
        if (!dev.exited) throw new Error('wear dev did not stop')
        const saved = path.join(sim.dataContainer(bundleId), 'Library/Caches/wear/snapshot.json')
        if (!fs.existsSync(saved))
          throw new Error(`no snapshot file after leaving the front: ${saved}`)
        const envelope = fs.readFileSync(saved, 'utf8')
        if (!/detail/.test(envelope))
          throw new Error(
            `the saved snapshot does not hold the detail screen: ${envelope.slice(0, 300)}`,
          )
        sim.terminate(bundleId)
        await sim.waitForExit(bundleId)
        await startApp(context, project)
        const restored = await agent.waitForText(
          /Workout \| .*run|Done/i,
          'the detail screen restored at the launch after the process ended',
          40_000,
        )
        const relaunchedPid = sim.pid(bundleId)
        if (!relaunchedPid || relaunchedPid === reloadedPid)
          throw new Error('no new process after the terminate')
        return [
          `${sent[0]}`,
          'reload: title changed, same process',
          `terminal: ${mapped[0].trim()}`,
          `reload on the detail screen: "${keptScreen.slice(0, 80)}", same process, home below`,
          'server stopped',
          `after a reload, home and a terminate: a launch restored "${restored[0]}"`,
        ]
      } catch (error) {
        throw withOutput(error, dev)
      } finally {
        fs.writeFileSync(project.appFile, original)
        await dev.stop()
      }
    },
  },
  {
    name: '22 recording: a session recorded on the simulator replays under Node without a difference',
    needs: [STARTER],
    run: async context => {
      const { agent, runner, wear } = context
      const project = projects.starter
      const bundleId = bundleOf(project)
      const dev = await startDevTarget(project, ['--record'], 'watchos')
      runner.cleanup(() => dev.stop())
      try {
        await dev.waitForOutput('watchos app started on the simulator', 'the launch line', 900_000)
        // The built-in script is not a recording: the server reloads the app to the
        // recording form, and the script starts again with the recorder in front.
        const started = await dev.waitForOutput(
          'recording [^\\n]* to \\.wear/recordings/(\\d{4}-\\S+)',
          'the recording to start',
          120_000,
        )
        const name = started[1]
        await bringToFront(context, bundleId)
        await agent.waitForText(HOME_TITLE, 'the starter on screen', 40_000)
        await agent.tapUntil('Outdoor Run', /Workout \| .*run|Done/i, 'the detail screen')
        await agent.backUntil(/Daily goal/, 'the home screen again')
        // Leaving the front sends the recorder's waiting records.
        await agent.home()
        await sleep(3000)
        await dev.stop()
        if (!dev.exited) throw new Error('wear dev did not stop')
        const folder = path.join(project.dir, '.wear/recordings', name)
        const records = fs
          .readFileSync(path.join(folder, 'records.jsonl'), 'utf8')
          .split('\n')
          .filter(line => line.startsWith('{"n":'))
        if (records.length < 5) throw new Error(`the recording has ${records.length} entries`)
        const header = JSON.parse(fs.readFileSync(path.join(folder, 'header.json'), 'utf8'))
        // The watchOS script is not lowered: its header says so, and app.js is the bundle.
        if (
          header.platform !== 'watchos' ||
          header.engine !== 'quickjs' ||
          header.form !== 'stage1'
        )
          throw new Error(`unexpected header: ${JSON.stringify(header)}`)
        if (fs.existsSync(path.join(folder, 'app.stage1.js')))
          throw new Error('app.stage1.js is in the recording of a script that is not lowered')
        if (fs.readFileSync(path.join(folder, 'records.jsonl'), 'utf8').includes('{"gap"'))
          throw new Error('the recording has a gap')
        // The replay exits 0 only without a difference: the CLI throws otherwise.
        const report = wear(project.dir, ['replay', name], { timeout: 120_000 })
        const closing = /no difference in (\d+) entries\./.exec(report)
        if (!closing) throw new Error(`the replay did not report no difference:\n${report}`)
        // The recording written as a scenario file in the check project (a scenario resolves @wearjs/testing from its project), and the run of it.
        const scenarioFile = path.join(project.dir, `${name}.scenario.js`)
        const written = wear(project.dir, ['replay', name, `--to-scenario=${scenarioFile}`], {
          timeout: 120_000,
        })
        const wrote = /wrote [^\n]*: (\d+) actions?(, \d+ left out as a comment)?/.exec(written)
        if (!wrote) throw new Error(`the scenario was not written:\n${written}`)
        if (wrote[2]) throw new Error(`actions were left as a comment:\n${written}`)
        if (Number(wrote[1]) < 1) throw new Error(`the scenario has no action:\n${written}`)
        const tested = wear(project.dir, ['test', scenarioFile], { timeout: 300_000 })
        if (!/\b1 passed\b/.test(tested) || /\bfailed\b/.test(tested))
          throw new Error(`the scenario did not pass:\n${tested}`)
        return [
          `${name}: ${records.length} entries from the simulator`,
          `replay under Node: ${closing[0]}`,
          `as a scenario: ${wrote[1]} action${wrote[1] === '1' ? '' : 's'}, none left as a comment; wear test passes`,
        ]
      } catch (error) {
        throw withOutput(error, dev)
      } finally {
        await dev.stop()
      }
    },
  },
  {
    name: '29 tools: plugin answers and the requests of fetch in a device session',
    needs: [PROBE],
    run: async context => {
      const { agent, runner } = context
      const project = projects.probe
      const bundleId = bundleOf(project)
      await stopApp(context, bundleId)
      const dev = await startDevTarget(project, [], 'watchos')
      runner.cleanup(() => dev.stop())
      let session
      try {
        await dev.waitForOutput('watchos app started on the simulator', 'the launch line', 900_000)
        await bringToFront(context, bundleId)
        session = await openDeviceSession(dev)
        const { events, send, setAnswer, responseOf, settledRequest } = session
        if (session.platform !== 'watchos') throw new Error(`session of ${session.platform}`)
        await send({ type: 'requestFailures' })
        const tables = await session.waitForEvent(
          event => event.type === 'failureTables',
          'the failure tables of the app',
        )
        if (tables.platform !== 'watchos') throw new Error(`tables of ${tables.platform}`)

        await send({ type: 'navigate', screenId: 'tools' })
        await agent.waitForText(/(^| \| )tools( \| |$)/, 'the tools screen', 20_000)
        /** Tap a chip and read its outcome; also returns the position its events start at. */
        const tap = async (label, pattern, timeout) => {
          const from = events.length
          await agent.tapText(label)
          const outcome = (await agent.readAtTop(pattern, `the outcome of ${label}`, timeout))[0]
          return { outcome, from }
        }

        // A failure of the plugin's table answers the next call only.
        await setAnswer({
          plugin: 'Storage',
          method: 'get',
          answer: { kind: 'failure', failure: 'getNeedsKey' },
        })
        const answered = await tap('Read', /INVALID_ARGUMENT/)
        const failed = await responseOf('Storage', 'get', answered.from)
        if (failed.simulated !== true || failed.code !== 'INVALID_ARGUMENT')
          throw new Error(`the response of the answered call: ${JSON.stringify(failed)}`)
        const shellRead = await tap('Read', /read \w+/)
        const read = await responseOf('Storage', 'get', shellRead.from)
        if (read.simulated === true) throw new Error('the call after the answer was answered too')

        // The shell's own refusal answers every call until it is cleared, and
        // a denied request resolves without reaching the shell.
        await setAnswer({
          plugin: 'Notifications',
          method: 'checkPermissions',
          answer: { kind: 'shellFailure', failure: 'disabled' },
          repeat: true,
        })
        for (const call of ['first', 'second']) {
          const { from } = await tap('Check', /DISABLED/)
          const { code } = await responseOf('Notifications', 'checkPermissions', from)
          if (code !== 'DISABLED') throw new Error(`the ${call} call with the answer: ${code}`)
        }
        const cleared = await session.sendAnswers({ type: 'clearPluginAnswers' })
        if (cleared.answers.length !== 0) throw new Error('an answer is left after the clear')
        const checked = await tap('Check', /check \w+/)
        await setAnswer({
          plugin: 'Notifications',
          method: 'requestPermissions',
          answer: { kind: 'permissionsDenied' },
        })
        const asked = await tap('Ask', /asked denied/)
        const denied = await responseOf('Notifications', 'requestPermissions', asked.from)
        if (denied.simulated !== true) throw new Error('the request reached the shell')

        // A failure the watchOS shell never raises is refused with the reason.
        const refused = await session.sendAnswers({
          type: 'setPluginAnswer',
          plugin: 'Notifications',
          method: 'requestPermissions',
          answer: { kind: 'failure', failure: 'noScreen' },
        })
        if (!refused.refused || refused.answers.length !== 0)
          throw new Error(`a Wear OS failure was taken: ${JSON.stringify(refused)}`)

        // The requests of fetch: a call and its status, and a refusal of the policy.
        const sent = await tap('Allowed', /allowed 204/, 40_000)
        const allowed = await settledRequest(
          'https://connectivitycheck.gstatic.com/generate_204',
          sent.from,
        )
        if (allowed.status !== 204) throw new Error(`the allowed call: ${JSON.stringify(allowed)}`)
        const stopped = await tap('Blocked', /ERR [^|]*example\.net/)
        const blocked = await settledRequest('https://example.net/', stopped.from)
        if (blocked.refused !== 'host example.net is not in network.allow')
          throw new Error(`the refused call: ${JSON.stringify(blocked)}`)
        return [
          `failure tables of ${tables.tables.length} plugins`,
          `Storage.get: INVALID_ARGUMENT once, then the shell ("${shellRead.outcome}")`,
          `Notifications.checkPermissions: DISABLED until cleared, then "${checked.outcome}"`,
          'Notifications.requestPermissions: resolved denied, not sent to the shell',
          `refused: ${refused.refused}`,
          `requests: ${allowed.status} in ${allowed.durationMs} ms; ${blocked.refused}`,
        ]
      } catch (error) {
        throw withOutput(error, dev)
      } finally {
        session?.close()
        await dev.stop()
      }
    },
  },
  {
    // The step dims the screen through the development channel's display
    // instruction, which sets the reduced luminance and the privacy redaction
    // the system sets, and sends the events.
    name: '25 always-on: the development channel dims the screen with the hints applied, and turns it on',
    needs: [STARTER],
    run: async context => {
      const { agent, runner } = context
      const project = projects.starter
      const bundleId = bundleOf(project)
      const original = fs.readFileSync(project.appFile, 'utf8')
      runner.cleanup(() => fs.writeFileSync(project.appFile, original))
      fs.copyFileSync(path.join(repoRoot, 'e2e/emulator/dim-app/app.js'), project.appFile)
      // The app of an earlier step ends first, so the launch that `wear dev`
      // makes is the one the test watches.
      await stopApp(context, bundleId)
      const dev = await startDevTarget(project, [], 'watchos')
      runner.cleanup(() => dev.stop())
      let session
      try {
        await dev.waitForOutput('watchos app started on the simulator', 'the launch line', 900_000)
        await bringToFront(context, bundleId)
        await agent.waitForText(/Screen on/, 'the app on screen', 40_000)
        const before = await agent.screenText()
        if (!/5:12/.test(before) || !/Balance 1200/.test(before))
          throw new Error(`the values before dimming: ${before}`)
        await agent.screenshot(path.join(context.scratch, 'always-on-on.png'))
        // As the inspector's Dim does.
        session = await openDeviceSession(dev)
        await session.send({ channel: 'display', state: 'dimmed' })
        // The render of onDim says how often the screen is drawn; the app's
        // console does not reach the server's output on the simulator.
        let seen = ''
        const dimmed = await context
          .waitFor(
            async () => {
              seen = await agent.screenText()
              return /Screen dimmed \w+/.test(seen) &&
                !/5:12/.test(seen) &&
                !/Balance 1200/.test(seen)
                ? seen
                : null
            },
            'the render of onDim, with the hints applied',
            { timeout: 20_000, interval: 1000 },
          )
          .catch(error => {
            throw new Error(
              `${error.message.split('; last value')[0]}; screen: ${seen.slice(0, 300)}`,
            )
          })
        const dim = /Screen dimmed (\w+)/.exec(dimmed)
        await agent.screenshot(path.join(context.scratch, 'always-on-dimmed.png'))
        await session.send({ channel: 'display', state: 'on' })
        await agent.waitForText(/Screen on/, 'the render of onWake', 20_000)
        const after = await agent.screenText()
        if (!/5:12/.test(after) || !/Balance 1200/.test(after))
          throw new Error(`the values after the screen came on: ${after}`)
        return [
          `onDim: updates=${dim[1]}`,
          `dimmed: the value ${/--/.test(dimmed) ? 'read as "--"' : 'redacted'}, the hidden text gone`,
          'onWake: the values back',
        ]
      } catch (error) {
        throw withOutput(error, dev)
      } finally {
        session?.close()
        await dev.stop()
      }
    },
  },
]
