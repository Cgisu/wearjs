import { Command } from 'commander'
import pc from 'picocolors'
import { configWarnings } from './config'
import { initProject } from './commands/init'
import { addPlatform } from './commands/add'
import { syncProject } from './commands/sync'
import { runBuild } from './commands/build'
import { DEFAULT_DEV_PORT, startDevServer } from './commands/dev'
import {
  doctor,
  formatDevicesJson,
  listDevices,
  openPlatform,
  runPlatform,
} from './commands/vendor'
import { captureCommand, commandExists, runCommand } from './exec'
import { log } from './log'
import { PLATFORM_NAMES } from './platforms'
import { cliVersion } from './version'

export * from './config'
export * from './config-spec'
export * from './platforms'
export { initProject } from './commands/init'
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

const deps = { runner: runCommand, checker: commandExists, capture: captureCommand }
const platformList = PLATFORM_NAMES.join(' | ')

export function buildProgram(cwd = process.cwd()): Command {
  const program = new Command()
  program
    .name('wear')
    .description(
      'Build smartwatch apps for Apple watchOS and Google Wear OS from one JavaScript codebase',
    )
    .version(cliVersion())

  program
    .command('init')
    .description('Create wear.config.json and a starter Glance app')
    .argument('<appName>', 'human readable app name, e.g. "My Watch App"')
    .argument('<appId>', 'reverse-DNS id, e.g. com.example.mywatchapp')
    .option('--app-dir <dir>', 'directory of the app source', 'app')
    .action((appName: string, appId: string, options: { appDir: string }) => {
      const { configPath } = initProject({
        projectDir: cwd,
        appName,
        appId,
        appDir: options.appDir,
      })
      log.success(`Created ${configPath}`)
      log.info(`Next: npm install @wearjs/core @wearjs/ui, then wear add <${platformList}>`)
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
    .action((platform: string | undefined, options: { dev?: boolean }) => {
      for (const warning of configWarnings(cwd)) {
        log.warn(warning)
      }
      for (const result of syncProject(cwd, platform, { dev: options.dev })) {
        log.success(
          `${result.platform}: bundled app.js (${(result.bundleBytes / 1024).toFixed(1)} kB)` +
            refreshedNote(result.refreshed.length),
        )
      }
    })

  program
    .command('dev')
    .description('Serve the app in a browser preview that rebuilds and reloads on change')
    .option('--port <n>', 'port on 127.0.0.1', String(DEFAULT_DEV_PORT))
    .option('--skin <skin>', 'watchos | wearos')
    .option('--size <id>', 'device size, e.g. watchos-45 or wearos-large')
    .option('--open', 'open the page in the default browser')
    .option('--embed', 'also print an embed URL that lets an editor frame the page')
    .option('--devices', 'print the address and token a device-side client uses to connect')
    .action(
      async (options: {
        port: string
        skin?: 'watchos' | 'wearos'
        size?: string
        open?: boolean
        embed?: boolean
        devices?: boolean
      }) => {
        if (!/^\d+$/.test(options.port)) {
          throw new Error(`Invalid port "${options.port}". Use --port <0-65535>.`)
        }
        const server = await startDevServer(cwd, {
          port: Number(options.port),
          skin: options.skin,
          size: options.size,
          open: options.open,
          embed: options.embed,
          devices: options.devices,
          log: line => log.info(line),
        })
        log.info('Press Ctrl+C to stop.')
        await new Promise<void>(resolve => {
          const stop = (): void => resolve()
          process.once('SIGINT', stop)
          process.once('SIGTERM', stop)
        })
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
    .action(
      async (platform: string, options: { device?: boolean; dev?: boolean; release?: boolean }) => {
        // The native project is generated: build what the current CLI and
        // wear.config.json produce, never a stale shell or bundle.
        const result = await runBuild(cwd, platform, options, deps)
        for (const synced of result.synced) {
          log.step(
            `${synced.platform}: synced app.js (${(synced.bundleBytes / 1024).toFixed(1)} kB)` +
              refreshedNote(synced.refreshed.length),
          )
        }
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
    .option('--device [name]', 'run on a paired real watch (optionally matched by name)')
    .option('--dev', 'build with developer-tools hooks enabled')
    .action(async (platform: string, options: { device?: boolean | string; dev?: boolean }) => {
      // Like Capacitor's `cap run`: sync first so the deployed app always
      // carries the latest bundle, then build + deploy + launch.
      for (const result of syncProject(cwd, platform, { dev: options.dev })) {
        log.step(
          `${result.platform}: synced app.js (${(result.bundleBytes / 1024).toFixed(1)} kB)` +
            refreshedNote(result.refreshed.length),
        )
      }
      const { executed, notes } = await runPlatform(cwd, platform, deps, {
        device: options.device,
      })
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
        const mark = device.state === 'ready' ? pc.green('✔') : pc.yellow('○')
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
    .command('doctor')
    .description('Check that platform toolchains are installed')
    .action(() => {
      const report = doctor(commandExists)
      log.info(
        `${report.node.ok ? pc.green('✔') : pc.red('✖')} node ${report.node.version} (>= 20 required)`,
      )
      for (const check of report.checks) {
        const mark = check.ok ? pc.green('✔') : pc.yellow('○')
        log.info(
          `${mark} [${check.platform}] ${check.command}${check.ok ? '' : ` — ${check.hint}`}`,
        )
      }
      for (const warning of configWarnings(cwd)) {
        log.info(`${pc.yellow('○')} [config] ${warning}`)
      }
    })

  return program
}

export async function main(argv: string[]): Promise<void> {
  await buildProgram().parseAsync(argv)
}
