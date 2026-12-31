import * as readline from 'readline'
import { Command } from 'commander'
import { configWarnings } from './config'
import { initProject } from './commands/init'
import { addPlatform } from './commands/add'
import { syncProject } from './commands/sync'
import type { SyncResult } from './commands/sync'
import { runBuild } from './commands/build'
import { DEFAULT_DEV_PORT, startDevServer } from './commands/dev'
import { parseRedactNames } from './commands/dev-record'
import { startDevTarget } from './commands/dev-target'
import { checkInstalledVersions, runDoctor } from './commands/doctor-config'
import { checkBundle, formatBundleCheck } from './commands/check'
import { runTests, runTestsOnDevice } from './commands/test'
import { runReplay, runReplayOnServer } from './commands/replay'
import type { PushOptions } from './commands/push'
import { defaultPushDeps, runPush } from './commands/push'
import { formatDevicesJson, listDevices, openPlatform, runPlatform } from './commands/vendor'
import { captureCommand, commandExists, runCommand, runCommandToStderr, spawnStream } from './exec'
import { colors, log } from './log'
import { PLATFORM_NAMES } from './platforms'
import { cliVersion } from './version'

export * from './config'
export * from './config-spec'
export * from './platforms'
export * from './banner'
export * from './prompts'
export { leadLines, printLead, printCreateLead, TILE_COMMANDS } from './lead'
export { BUILTIN_PLUGINS, pluginCapability, pluginSlug } from './plugins/builtin'
export { commandExists, spawnPlan } from './exec'
export { cliVersion } from './version'
export { failureLines, formatLine, reportFailure } from './log'
export {
  initProject,
  packageNameFrom,
  starterAppJs,
  starterAppTs,
  starterScenario,
  PROJECT_DEPENDENCIES,
  TYPESCRIPT_RANGE,
} from './commands/init'
export type { InitOptions, InitResult } from './commands/init'
export { resolveAppEntry, APP_ENTRY_FILES } from './commands/sync'
export { addPlatform, addedPlatforms } from './commands/add'
export { syncProject } from './commands/sync'
export { runBuild } from './commands/build'
export type { BuildOptions, BuildResult } from './commands/build'
export {
  startDevServer,
  DEV_URL_PREFIX,
  DEVICE_LINE_PREFIX,
  EMBED_URL_PREFIX,
} from './commands/dev'
export type { DevServer, DevServerOptions } from './commands/dev'
export { startDevTarget, parseConsoleLine, createConsoleParser } from './commands/dev-target'
export type { DevTargetOptions, DevTargetSession, ConsoleMessage } from './commands/dev-target'
export {
  checkInstalledVersions,
  reviewConfig,
  reviewVersions,
  runDoctor,
} from './commands/doctor-config'
export type { Finding, FindingLevel, ReviewInput, UnknownKeyInput } from './commands/doctor-config'
export { checkBundle, formatBundleCheck, problemFromMessage } from './commands/check'
export type { BundleCheck, BundleProblem } from './commands/check'
export { runTests, runTestsOnDevice } from './commands/test'
export type { TestCommandOptions, TestRun } from './commands/test'
export {
  defaultPlatforms,
  findProject,
  findScenarioFiles,
  runScenario,
  runScenarioFiles,
  SCENARIO_FILE,
  TEST_PLATFORMS,
} from './testing/scenarios'
export type {
  BundleKind,
  ScenarioResult,
  ScenarioRunOptions,
  TestPlatform,
} from './testing/scenarios'
export { launchApp, LaunchedApp } from './testing/launch'
export type { LaunchOptions } from './testing/launch'
export {
  buildPlatform,
  runPlatform,
  openPlatform,
  doctor,
  listDevices,
  formatDevicesJson,
} from './commands/vendor'

const refreshedNote = (count: number): string =>
  count > 0 ? `, refreshed ${count} shell file${count === 1 ? '' : 's'}` : ''

/** The images that went into a platform project, for the sync lines; empty when there are none. */
const imagesNote = (assets: SyncResult['assets']): string =>
  assets.count > 0
    ? `, ${assets.count} image${assets.count === 1 ? '' : 's'} (${(assets.bytes / 1024).toFixed(1)} kB)`
    : ''

/**
 * The files of the assets folder that were left out and what the bundle uses
 * that a watch engine lacks, named once however many platforms synced, and
 * each platform's warnings about its generated files.
 */
const warnSkippedImages = (results: SyncResult[]): void => {
  const skipped = results[0]?.assets.skipped ?? []
  if (skipped.length > 0) {
    log.warn(`not copied from the assets folder:\n  ${skipped.join('\n  ')}`)
  }
  const lock = results[0]?.lockChanges ?? []
  if (lock.length > 0) {
    log.info(`wear-plugins.lock.json changed:\n  ${lock.join('\n  ')}`)
  }
  for (const warning of results[0]?.engineWarnings ?? []) {
    log.warn(warning)
  }
  for (const warning of results.flatMap(result => result.shellWarnings ?? [])) {
    log.warn(warning)
  }
}

/**
 * The version rule of `wear doctor` before a command bundles the app: mixed
 * @wearjs versions stop `wear sync`, `wear build` and `wear run` (`stop`), and
 * are printed as a warning by `wear dev`, which may look at that state.
 */
const checkVersions = (cwd: string, stop: boolean): void => {
  for (const warning of checkInstalledVersions(cwd, { stop })) {
    log.warn(warning)
  }
}

const deps = {
  runner: runCommand,
  checker: commandExists,
  capture: captureCommand,
  spawnStream,
}
const platformList = PLATFORM_NAMES.join(' | ')

export function buildProgram(cwd = process.cwd()): Command {
  const program = new Command()
  program
    .name('wear')
    .description('Create, build and run wear.js smartwatch apps')
    .version(cliVersion())
    .option('--no-banner', 'print the name as text instead of the banner or the name tile')
    .option('--no-color', 'print without colour')

  program
    .command('init')
    .description('Create wear.config.json and a starter Glance app')
    .argument('<appName>', 'human readable app name, e.g. "My Watch App"')
    .argument('<appId>', 'reverse-DNS id, e.g. com.example.mywatchapp')
    .option('--app-dir <dir>', 'directory of the app source', 'app')
    .option(
      '--typescript',
      'write the starter as app.ts with typed routes, a tsconfig.json, and a package.json when there is none',
    )
    .action((appName: string, appId: string, options: { appDir: string; typescript?: boolean }) => {
      const { configPath, notes } = initProject({
        projectDir: cwd,
        appName,
        appId,
        appDir: options.appDir,
        typescript: options.typescript,
        packageJson: options.typescript,
      })
      log.success(`Created ${configPath}`)
      for (const note of notes) {
        log.warn(note)
      }
      if (options.typescript) {
        log.info(
          `Next: npm install, then wear add <${platformList}>. npm run typecheck checks the types; wear dev and wear sync remove them. npm test runs ${options.appDir}/app.scenario.ts.`,
        )
      } else {
        // The packages of this CLI's version: one version of every @wearjs package.
        const at = `@${cliVersion()}`
        log.info(
          `Next: npm install @wearjs/core${at} @wearjs/ui${at} @wearjs/wearx${at} and npm install --save-dev @wearjs/testing${at}, then wear add <${platformList}>. wear test runs ${options.appDir}/app.scenario.js.`,
        )
      }
    })

  program
    .command('add')
    .description('Add a watch platform project under platforms/')
    .argument('<platform>', platformList)
    .action((platform: string) => {
      const result = addPlatform(cwd, platform)
      for (const file of result.files) {
        log.step(`created ${file}`)
      }
      log.success(`Added ${platform}. Run "wear sync" to bundle your app into it.`)
      for (const note of result.notes) {
        log.warn(note)
      }
    })

  program
    .command('sync')
    .description('Bundle the app and copy it into added platforms')
    .argument('[platform]', `optional: only sync one of ${platformList}`)
    .option('--dev', 'build with developer-tools hooks enabled')
    .option(
      '--check',
      'build the bundle and report its errors and warnings; writes nothing and needs no platform',
    )
    .option('--json', 'with --check: print { errors, warnings } as JSON and nothing else')
    .action(
      (
        platform: string | undefined,
        options: { dev?: boolean; check?: boolean; json?: boolean },
      ) => {
        if (options.json && !options.check) {
          throw new Error('--json needs --check: wear sync --check --json')
        }
        if (options.check) {
          if (platform !== undefined) {
            throw new Error(
              '--check takes no platform: every platform gets the same bundle. Run "wear sync --check".',
            )
          }
          if (!options.json) {
            for (const warning of configWarnings(cwd)) {
              log.warn(warning)
            }
          }
          const run = formatBundleCheck(checkBundle(cwd, { dev: options.dev }), {
            json: options.json,
          })
          run.lines.forEach(line => log.info(line))
          if (run.exitCode !== 0) process.exitCode = run.exitCode
          return
        }
        for (const warning of configWarnings(cwd)) {
          log.warn(warning)
        }
        checkVersions(cwd, true)
        const results = syncProject(cwd, platform, { dev: options.dev })
        for (const result of results) {
          log.success(
            `${result.platform}: bundled app.js (${(result.bundleBytes / 1024).toFixed(1)} kB)` +
              imagesNote(result.assets) +
              refreshedNote(result.refreshed.length),
          )
        }
        warnSkippedImages(results)
      },
    )

  program
    .command('dev')
    .description('Serve the app in a browser preview that rebuilds and reloads on change')
    .option('--port <n>', 'port on 127.0.0.1', String(DEFAULT_DEV_PORT))
    .option('--skin <skin>', 'watchos | wearos')
    .option('--size <id>', 'device size, e.g. watchos-45 or wearos-large')
    .option('--open', 'open the page in the default browser')
    .option('--embed', 'also print an embed URL that lets an editor frame the page')
    .option('--devices', 'print the address and token a device-side client uses to connect')
    .option(
      '--editor <command>',
      'editor a click on a stack frame opens (default: WEAR_EDITOR, VISUAL, EDITOR, then code)',
    )
    .option(
      '--target <platform>',
      'also build and launch a development build (watchos | wearos) that appears as a device session',
    )
    .option(
      '--device [name]',
      'with --target: a real watch instead of a simulator or emulator (optionally matched by name, identifier or serial)',
    )
    .option(
      '--record',
      'with --target or --devices: record each script start of a device session to .wear/recordings/',
    )
    .option(
      '--include-app-data',
      "with --record: also write the session's events, with the app's state and screens, and let a reload offer the app's saved snapshot",
    )
    .option(
      '--redact <name>',
      'with --record: withhold the answers and events of a plugin, or the response bodies of a host, from the recording; repeat it for more names',
      (name: string, names: string[]) => [...names, name],
      [] as string[],
    )
    .action(
      async (options: {
        redact: string[]
        port: string
        skin?: 'watchos' | 'wearos'
        size?: string
        open?: boolean
        embed?: boolean
        devices?: boolean
        editor?: string
        target?: string
        device?: boolean | string
        record?: boolean
        includeAppData?: boolean
      }) => {
        checkVersions(cwd, false)
        if (!/^\d+$/.test(options.port)) {
          throw new Error(`Invalid port "${options.port}". Use --port <0-65535>.`)
        }
        if (options.device && options.target === undefined) {
          throw new Error('--device needs --target <platform>, for example --target watchos.')
        }
        if (options.record && options.target === undefined && !options.devices) {
          throw new Error('--record needs a device session: add --target <platform> or --devices.')
        }
        if (options.includeAppData && !options.record) {
          throw new Error('--include-app-data needs --record.')
        }
        if (options.redact.length > 0 && !options.record) {
          throw new Error('--redact needs --record.')
        }
        const redact = parseRedactNames(options.redact)
        const serverOptions = {
          port: Number(options.port),
          skin: options.skin,
          size: options.size,
          open: options.open,
          embed: options.embed,
          devices: options.devices,
          editor: options.editor,
          ...(options.record
            ? { record: { appData: options.includeAppData === true, redact } }
            : {}),
        }
        const waitForStop = (): Promise<void> =>
          new Promise<void>(resolve => {
            const stop = (): void => resolve()
            process.once('SIGINT', stop)
            process.once('SIGTERM', stop)
          })
        if (options.target !== undefined) {
          const session = await startDevTarget(
            cwd,
            { target: options.target, device: options.device, server: serverOptions },
            { ...deps, log: line => log.info(line) },
          )
          // "r" + Enter starts the app again without rebuilding it.
          const input = readline.createInterface({ input: process.stdin })
          input.on('line', line => {
            if (line.trim().toLowerCase() === 'r') {
              session.relaunch().catch((error: unknown) => {
                log.error(error instanceof Error ? error.message : String(error))
              })
            }
          })
          await waitForStop()
          input.close()
          await session.close()
          return
        }
        const server = await startDevServer(cwd, { ...serverOptions, log: line => log.info(line) })
        log.info('Press Ctrl+C to stop.')
        await waitForStop()
        await server.close()
      },
    )

  program
    .command('build')
    .description('Sync, then build with the vendor toolchain (xcodebuild, gradle)')
    .argument('<platform>', platformList)
    .option('--device', 'build a signed app for a real watch instead of a simulator')
    .option('--dev', 'build with developer-tools hooks enabled')
    .option(
      '--release',
      'build the store artifact: an App Store Connect export (watchOS) or a signed app bundle (Wear OS)',
    )
    .option(
      '--measure',
      'build the measure variant: the production bundle with the recorder of the performance guide, never a store artifact',
    )
    .action(
      async (
        platform: string,
        options: { device?: boolean; dev?: boolean; release?: boolean; measure?: boolean },
      ) => {
        // The native project is generated: build what the current CLI and
        // wear.config.json produce, never a stale shell or bundle.
        checkVersions(cwd, true)
        const result = await runBuild(cwd, platform, options, deps)
        for (const synced of result.synced) {
          log.step(
            `${synced.platform}: synced app.js (${(synced.bundleBytes / 1024).toFixed(1)} kB)` +
              imagesNote(synced.assets) +
              refreshedNote(synced.refreshed.length),
          )
        }
        warnSkippedImages(result.synced)
        log.success(`${platform} build finished (${result.executed.length} steps)`)
        for (const line of result.summary) {
          log.info(line)
        }
      },
    )

  program
    .command('run')
    .description('Sync, build, and launch on a simulator/emulator, or a real watch with --device')
    .argument('<platform>', platformList)
    .option(
      '--device [name]',
      'run on a paired real watch (optionally matched by name or identifier)',
    )
    .option('--dev', 'build with developer-tools hooks enabled')
    .action(async (platform: string, options: { device?: boolean | string; dev?: boolean }) => {
      // Like Capacitor's `cap run`: sync first so the deployed app always
      // carries the latest bundle, then build + deploy + launch.
      checkVersions(cwd, true)
      const synced = syncProject(cwd, platform, { dev: options.dev })
      for (const result of synced) {
        log.step(
          `${result.platform}: synced app.js (${(result.bundleBytes / 1024).toFixed(1)} kB)` +
            imagesNote(result.assets) +
            refreshedNote(result.refreshed.length),
        )
      }
      warnSkippedImages(synced)
      const { executed, notes } = await runPlatform(
        cwd,
        platform,
        { ...deps, log: line => log.step(line) },
        { device: options.device },
      )
      if (executed.length > 0) {
        log.success(`${platform} launched${options.device ? ' on the watch' : ''}`)
      }
      for (const note of notes) {
        log.warn(note)
      }
    })

  program
    .command('devices')
    .description('List watches, simulators, and emulators available as run targets')
    .option('--json', 'print the list as a JSON array and nothing else')
    .action(async (options: { json?: boolean }) => {
      const devices = await listDevices(deps)
      if (options.json) {
        console.log(formatDevicesJson(devices))
        return
      }
      if (devices.length === 0) {
        log.info(
          'No watches, simulators, or emulators found. Run "wear doctor" to check toolchains.',
        )
        return
      }
      for (const device of devices) {
        const paint = colors()
        const mark = device.state === 'ready' ? paint.green('✔') : paint.yellow('○')
        log.info(
          `${mark} [${device.platform}] ${device.name} — ${device.kind}, ${device.state} (${device.id})`,
        )
      }
    })

  program
    .command('open')
    .description('Open the platform project in the vendor IDE')
    .argument('<platform>', platformList)
    .action(async (platform: string) => {
      await openPlatform(cwd, platform, deps)
    })

  program
    .command('push')
    .description('Send a push notification to the app on a watch through APNs or Firebase')
    .requiredOption('--title <text>', 'notification title')
    .option('--body <text>', 'notification text')
    .option('--data <json>', 'a JSON object delivered to the app with the notification')
    .option('--priority <level>', 'low | default | high', 'default')
    .option('--id <id>', 'notification id (default: push- and the time in milliseconds)')
    .option(
      '--category <name>',
      'a push category the app registered with registerForPush, whose buttons the notification shows',
    )
    .option('--platform <platform>', 'watchos | wearos (default: the platform the project has)')
    .option('--token <token>', 'device token (default: the cached one, else read from the watch)')
    .option('--production', 'send through api.push.apple.com instead of the sandbox')
    .option(
      '--project <dir>',
      'project directory (default: WEAR_PROJECT, else the nearest one above)',
    )
    .option('--dry-run', 'print the request without sending it or reading the key')
    .action(async (options: PushOptions) => {
      const lines = await runPush(options, defaultPushDeps(deps.capture, cwd))
      if (options.dryRun) lines.forEach(line => log.info(line))
      else lines.forEach(line => log.success(line))
    })

  program
    .command('test')
    .description("Run the app's scenario files on Node, once for each platform")
    .argument(
      '[files...]',
      'scenario files; by default each file of the app folder whose name ends in .scenario.js or .scenario.ts',
    )
    .option('--platform <platform>', 'one platform instead of each: watchos or wearos')
    .option('--bundle <bundle>', 'the bundle every scenario runs: dev (the default) or release')
    .option('--update', 'rewrite the stored snapshots')
    .option('--json', 'print one result object per scenario and platform as JSON and nothing else')
    .option(
      '--engine <engine>',
      "also run each scenario in a watch engine, against Node's transcript: quickjs",
    )
    .option(
      '--target <platform>',
      "also run each scenario in the app on a simulator or emulator (watchos | wearos), against Node's transcript",
    )
    .action(
      async (
        files: string[],
        options: {
          platform?: string
          bundle?: string
          update?: boolean
          json?: boolean
          engine?: string
          target?: string
        },
      ) => {
        const ci = process.env.CI
        const testOptions = {
          files,
          ...options,
          ci: ci !== undefined && ci !== '' && ci !== 'false' && ci !== '0',
          // With --json the progress goes to stderr, and stdout has the JSON only.
          log: options.json
            ? (line: string) => process.stderr.write(`${line}\n`)
            : (line: string) => log.step(line),
        }
        const run =
          options.target === undefined
            ? runTests(cwd, testOptions)
            : await runTestsOnDevice(
                cwd,
                testOptions,
                // The builds' output stays off stdout, which has the JSON only.
                options.json ? { ...deps, runner: runCommandToStderr } : deps,
              )
        run.lines.forEach(line => log.info(line))
        if (run.exitCode !== 0) process.exitCode = run.exitCode
      },
    )

  program
    .command('replay')
    .description(
      'Run a recording of wear dev --record again under Node and report where it differs from the watch',
    )
    .argument(
      '[recording]',
      'a folder name under .wear/recordings/, or the path of a recording; default: the newest',
    )
    .option('--list', 'list the recordings of the project, newest first')
    .option(
      '--trust',
      'replay a recording from outside .wear/recordings/: its scripts run with your rights',
    )
    .option('--strict', 'stop at the first difference of any kind')
    .option('--until <n>', 'end the replay after entry <n> and report what ran up to it')
    .option(
      '--inspect [port]',
      "open Node's inspector on 127.0.0.1 (default port 9229, 0 for a free one) and wait for a debugger; write it as --inspect=<port>",
    )
    .option(
      '--break <where>',
      'with --inspect: pause before the app script (start), before the first entry the watch flagged error (error), or before entry <n>',
    )
    .option(
      '--to <url>',
      'run the replay as a session of a running wear dev: the address on its "device:" line (wear dev --devices)',
    )
    .option('--token <token>', 'with --to: the token on that line (default: WEAR_DEVICE_TOKEN)')
    .option(
      '--to-scenario [file]',
      "write the recording as a scenario file for wear test instead of replaying it (default: <name>.scenario.js beside the recording's folder); write it as --to-scenario=<file>",
    )
    .option('--update', 'with --to-scenario: replace the file when it exists')
    .action(
      async (
        recording: string | undefined,
        options: {
          list?: boolean
          trust?: boolean
          strict?: boolean
          until?: string
          inspect?: string | boolean
          break?: string
          to?: string
          token?: string
          toScenario?: string | true
          update?: boolean
        },
      ) => {
        if (options.update && options.toScenario === undefined) {
          throw new Error('--update needs --to-scenario.')
        }
        if (options.toScenario !== undefined) {
          const unwritable = (
            [
              ['--list', options.list],
              ['--inspect', options.inspect],
              ['--break', options.break],
              ['--to', options.to],
              ['--strict', options.strict],
            ] as const
          ).find(([, value]) => value !== undefined && value !== false)
          if (unwritable !== undefined) {
            throw new Error(
              `--to-scenario writes a file and runs no report or debugger: it does not go with ${unwritable[0]}.`,
            )
          }
          if (
            typeof options.toScenario === 'string' &&
            !/\.scenario\.[jt]s$/.test(options.toScenario)
          ) {
            throw new Error(
              `--to-scenario takes a file name that ends in .scenario.js or .scenario.ts: --to-scenario=<file>. "${options.toScenario}" is not one; a recording's name goes before the options.`,
            )
          }
        }
        let to: { base: string; token: string } | undefined
        if (options.to !== undefined) {
          const token = options.token ?? process.env.WEAR_DEVICE_TOKEN
          if (!token) {
            throw new Error(
              '--to needs the device token: add --token <token>, or set WEAR_DEVICE_TOKEN. "wear dev --devices" prints the address and the token on its "device:" line.',
            )
          }
          to = { base: options.to.replace(/\/+$/, ''), token }
        } else if (options.token !== undefined) {
          throw new Error('--token needs --to.')
        }
        let inspect: number | undefined
        if (options.inspect !== undefined) {
          const port = typeof options.inspect === 'string' ? options.inspect : '9229'
          if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) {
            throw new Error(
              `--inspect takes a port: --inspect=9229. "${port}" is not one; a recording's name goes before the options.`,
            )
          }
          inspect = Number(port)
        }
        let breakAt: 'start' | 'error' | number | undefined
        if (options.break !== undefined) {
          if (inspect === undefined) {
            throw new Error('--break needs --inspect.')
          }
          if (options.break === 'start' || options.break === 'error') {
            breakAt = options.break
          } else if (/^\d+$/.test(options.break)) {
            breakAt = Number(options.break)
          } else {
            throw new Error(
              `--break takes start, error or an entry number, not "${options.break}".`,
            )
          }
        }
        if (options.until !== undefined && !/^\d+$/.test(options.until)) {
          throw new Error(`--until takes an entry number, not "${options.until}".`)
        }
        const replayOptions = {
          recording,
          list: options.list,
          trust: options.trust,
          strict: options.strict,
          until: options.until === undefined ? undefined : Number(options.until),
          inspect,
          breakAt,
          say: (line: string) => log.info(line),
          ...(options.toScenario === undefined ? {} : { toScenario: options.toScenario }),
          update: options.update,
        }
        const run =
          to !== undefined && !options.list
            ? await runReplayOnServer(cwd, replayOptions, to)
            : runReplay(cwd, replayOptions)
        run.lines.forEach(line => log.info(line))
        if (run.exitCode !== 0) process.exitCode = run.exitCode
      },
    )

  program
    .command('doctor')
    .description('Check platform toolchains and review the project configuration')
    .option('--json', 'print { tools, config } as JSON and nothing else')
    .action((options: { json?: boolean }) => {
      const run = runDoctor(cwd, { checker: commandExists }, { json: options.json })
      run.lines.forEach(line => log.info(line))
      if (run.exitCode !== 0) process.exitCode = run.exitCode
    })

  return program
}

export async function main(argv: string[]): Promise<void> {
  await buildProgram().parseAsync(argv)
}
