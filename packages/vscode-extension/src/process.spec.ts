import { buildInvocation, previewTargetCommand, runTargetCommand } from './cli'
import type { Target } from './cli'
import { processArgs, runCapture, windowsArg } from './process'

const watch = (name: string, platform: Target['platform'] = 'wearos'): Target => ({
  platform,
  name,
  kind: 'physical',
  state: 'ready',
  id: 'A1',
})

describe('arguments on Windows, where they go through cmd.exe', () => {
  it('quotes every argument, so spaces and apostrophes stay inside one', () => {
    const invocation = buildInvocation('npx --no -- wear', runTargetCommand(watch("Ada's Watch 5")))
    expect(processArgs(invocation, true)).toEqual({
      command: '"npx"',
      args: ['"--no"', '"--"', '"wear"', '"run"', '"wearos"', '"--device=Ada\'s Watch 5"'],
    })
  })

  it('passes adb serials, model names and paths as they are', () => {
    for (const value of [
      'emulator-5554',
      '192.168.1.20:37155',
      'adb-R5CT1234ABC-xyz._adb-tls-connect._tcp',
      'Galaxy Watch6 (R5CT)',
      'Montre d’Élodie',
      'C:\\Users\\dev\\node_modules\\.bin\\wear.cmd',
    ]) {
      expect(windowsArg(value)).toBe(`"${value}"`)
    }
  })

  it.each([
    'Watch" & calc & "',
    'a&calc',
    'a|b',
    'a>out.txt',
    'a<in',
    '%PATH%',
    '!x!',
    'a^b',
    'line\nbreak',
    'ends with \\',
  ])('refuses %p instead of escaping it', value => {
    expect(() => windowsArg(value)).toThrow('the Windows command shell would interpret')
    const invocation = buildInvocation('npx wear', previewTargetCommand(watch(value)))
    expect(() => processArgs(invocation, true)).toThrow('the Windows command shell would interpret')
  })

  it('leaves arguments untouched elsewhere, where no shell is involved', () => {
    const name = 'Watch" & calc & "'
    const invocation = buildInvocation('npx wear', runTargetCommand(watch(name)))
    expect(processArgs(invocation, false).args.pop()).toBe(`--device=${name}`)
  })

  it('reports a refused argument as a failed run instead of throwing', async () => {
    // The check refuses before anything is started, so the platform can be stood in for.
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      const invocation = buildInvocation('npx wear', runTargetCommand(watch('a&b')))
      const result = await runCapture(1000)(invocation, process.cwd())
      expect(result.code).toBeNull()
      expect(result.error).toContain('the Windows command shell would interpret')
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })
})
