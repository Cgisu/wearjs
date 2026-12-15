import * as os from 'os'
import { buildProgram } from './index'

/** Parses a command line with every command throwing instead of ending the process. */
const wear = (...args: string[]): Promise<unknown> => {
  const program = buildProgram(os.tmpdir())
  for (const command of [program, ...program.commands]) {
    command.exitOverride().configureOutput({ outputError: () => undefined })
  }
  return program.parseAsync(['node', 'wear', ...args])
}

const tooMany = (name: string, expected: number, got: number) => ({
  code: 'commander.excessArguments',
  message: `error: too many arguments for '${name}'. Expected ${expected} argument${expected === 1 ? '' : 's'} but got ${got}.`,
})

describe('the arguments of a command', () => {
  it('are refused past the ones a command takes', async () => {
    await expect(wear('doctor', 'extra')).rejects.toMatchObject(tooMany('doctor', 0, 1))
    await expect(wear('devices', 'extra')).rejects.toMatchObject(tooMany('devices', 0, 1))
    await expect(wear('dev', 'extra')).rejects.toMatchObject(tooMany('dev', 0, 1))
    await expect(wear('push', '--title', 'Done', 'extra')).rejects.toMatchObject(
      tooMany('push', 0, 1),
    )
    await expect(wear('sync', 'watchos', 'extra')).rejects.toMatchObject(tooMany('sync', 1, 2))
    await expect(wear('add', 'wearos', 'extra')).rejects.toMatchObject(tooMany('add', 1, 2))
    await expect(wear('init', 'My App', 'com.example.app', 'extra')).rejects.toMatchObject(
      tooMany('init', 2, 3),
    )
  })

  it('are any number of scenario files for wear test', () => {
    const test = buildProgram(os.tmpdir()).commands.find(command => command.name() === 'test')
    expect(test?.registeredArguments.map(argument => argument.variadic)).toEqual([true])
  })
})
