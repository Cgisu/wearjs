import {
  addCommand,
  buildCommand,
  buildInvocation,
  buildReleaseCommand,
  describeInvocation,
  devicesCommand,
  doctorCommand,
  doctorJsonCommand,
  previewCommand,
  previewTargetCommand,
  runSimulatorCommand,
  runTargetCommand,
  runWatchCommand,
  splitCommand,
  syncCheckCommand,
  syncCommand,
} from './cli'
import type { Target } from './cli'

const line = (setting: string, subcommand: ReturnType<typeof syncCommand>): string =>
  describeInvocation(buildInvocation(setting, subcommand))

const watch = (over: Partial<Target> = {}): Target => ({
  platform: 'watchos',
  name: 'Series 10',
  kind: 'physical',
  state: 'ready',
  id: 'A1',
  ...over,
})

describe('the CLI setting', () => {
  it('splits on whitespace and keeps quoted tokens whole', () => {
    expect(splitCommand('npx wear').map(arg => arg.value)).toEqual(['npx', 'wear'])
    expect(splitCommand('  pnpm   exec wear ').map(arg => arg.value)).toEqual([
      'pnpm',
      'exec',
      'wear',
    ])
    expect(splitCommand('"/opt/my tools/wear" --flag').map(arg => arg.value)).toEqual([
      '/opt/my tools/wear',
      '--flag',
    ])
  })

  it('passes every token as data, so shell syntax is never interpreted', () => {
    expect(splitCommand('npx wear; rm -rf').every(arg => arg.strong)).toBe(true)
  })

  it('falls back to the default for an empty setting', () => {
    // The default refuses to install anything: see DEFAULT_CLI_COMMAND.
    expect(line('   ', syncCommand())).toBe('"npx" "--no" "--" "wear" sync')
  })

  it('appends the subcommand to the setting', () => {
    const invocation = buildInvocation('pnpm exec wear', syncCommand())
    expect(invocation.command.value).toBe('pnpm')
    expect(invocation.args.map(arg => arg.value)).toEqual(['exec', 'wear', 'sync'])
  })
})

describe('command lines', () => {
  const all = (subcommand: ReturnType<typeof syncCommand>): string[] =>
    buildInvocation('npx wear', subcommand).args.map(arg => arg.value)

  it('builds the fixed commands', () => {
    expect(all(syncCommand())).toEqual(['wear', 'sync'])
    expect(all(doctorCommand())).toEqual(['wear', 'doctor'])
    expect(all(addCommand('wearos'))).toEqual(['wear', 'add', 'wearos'])
    expect(all(devicesCommand())).toEqual(['wear', 'devices', '--json'])
    expect(all(previewCommand())).toEqual(['wear', 'dev', '--port', '0', '--embed'])
    expect(all(doctorJsonCommand())).toEqual(['wear', 'doctor', '--json'])
    expect(all(syncCheckCommand())).toEqual(['wear', 'sync', '--check', '--json'])
  })

  it('names each task after the command', () => {
    expect(syncCommand().label).toBe('sync')
    expect(runSimulatorCommand('watchos').label).toBe('run watchos')
    expect(buildReleaseCommand('wearos').label).toBe('build wearos')
  })

  it('runs and builds for every platform', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      expect(all(runSimulatorCommand(platform))).toEqual(['wear', 'run', platform])
      expect(all(runWatchCommand(platform))).toEqual(['wear', 'run', platform, '--device'])
      expect(all(buildCommand(platform))).toEqual(['wear', 'build', platform])
      expect(all(buildCommand(platform, true))).toEqual(['wear', 'build', platform, '--device'])
      expect(all(buildReleaseCommand(platform))).toEqual(['wear', 'build', platform, '--release'])
    }
  })

  it('runs on the selected target: a simulator by platform, a watch by name', () => {
    expect(all(runTargetCommand(watch({ kind: 'simulator', platform: 'wearos' })))).toEqual([
      'wear',
      'run',
      'wearos',
    ])
    expect(all(runTargetCommand(watch()))).toEqual(['wear', 'run', 'watchos', '--device=Series 10'])
  })

  it('passes a device name with spaces and quotes as one data argument', () => {
    const name = `Isaias's "Watch" $(id) & more`
    const invocation = buildInvocation('npx wear', runTargetCommand(watch({ name })))
    const last = invocation.args[invocation.args.length - 1]
    expect(last).toEqual({ value: `--device=${name}`, strong: true })
    expect(invocation.args.filter(arg => arg.strong && arg.value.includes(name))).toHaveLength(1)
    // The fixed words are not data.
    expect(invocation.args.filter(arg => !arg.strong).map(arg => arg.value)).toEqual([
      'run',
      'watchos',
    ])
  })

  it('starts the preview with a development build on the selected target', () => {
    expect(all(previewTargetCommand(watch({ kind: 'simulator', platform: 'wearos' })))).toEqual([
      'wear',
      'dev',
      '--port',
      '0',
      '--embed',
      '--target',
      'wearos',
    ])
    const invocation = buildInvocation('npx wear', previewTargetCommand(watch()))
    expect(invocation.args.map(arg => arg.value).slice(-3)).toEqual([
      '--target',
      'watchos',
      '--device=Series 10',
    ])
    expect(invocation.args[invocation.args.length - 1].strong).toBe(true)
    expect(previewTargetCommand(watch()).label).toBe('dev --target watchos')
  })

  it('keeps a name that starts with a dash from becoming an option', () => {
    const last = buildInvocation('npx wear', runWatchCommand('wearos', '--help')).args.pop()
    expect(last?.value).toBe('--device=--help')
  })
})
