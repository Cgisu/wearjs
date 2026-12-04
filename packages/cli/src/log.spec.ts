import { outputFor } from './banner'
import { ConfigError } from './config'
import { failureLines, formatLine } from './log'

const tty = outputFor({ isTTY: true, columns: 80, env: { LANG: 'en_US.UTF-8' } })
const mono = outputFor({ isTTY: true, columns: 80, env: { LANG: 'en_US.UTF-8', NO_COLOR: '1' } })
const ascii = outputFor({ isTTY: true, columns: 80, env: { LANG: 'C', NO_COLOR: '1' } })
const plain = outputFor({ isTTY: false, env: {} })

describe('result lines', () => {
  it('start with a symbol in its colour in a terminal', () => {
    expect(formatLine('success', 'Added wearos.', tty)).toBe('\x1b[32m✔\x1b[39m Added wearos.')
    expect(formatLine('warn', 'Not copied', tty)).toBe('\x1b[33m▲\x1b[39m Not copied')
    expect(formatLine('error', 'Failed', tty)).toBe('\x1b[31m✖\x1b[39m Failed')
    expect(formatLine('step', 'created a', tty)).toBe('\x1b[2m›\x1b[22m created a')
  })

  it('keep the symbol without colour, and use ASCII without UTF-8', () => {
    expect(formatLine('success', 'Added wearos.', mono)).toBe('✔ Added wearos.')
    expect(formatLine('warn', 'Not copied', ascii)).toBe('! Not copied')
  })

  it('start with a status word in a CI log or a pipe, and align the next lines', () => {
    expect(formatLine('success', 'wearos: bundled app.js (1.0 kB)', plain)).toBe(
      'ok      wearos: bundled app.js (1.0 kB)',
    )
    expect(formatLine('warn', 'not copied from the assets folder:\n  a.gif', plain)).toBe(
      'warn    not copied from the assets folder:\n          a.gif',
    )
    expect(formatLine('error', 'x', plain)).toBe('error   x')
    expect(formatLine('step', 'created y', plain)).toBe('step    created y')
    expect(formatLine('warn', 'a\nb', mono)).toBe('▲ a\n  b')
  })
})

describe('a command that stops', () => {
  const error = new ConfigError(
    'capabilities.health is true, so watchos.healthShareUsageDescription is required.',
    ['watchos', 'healthShareUsageDescription'],
    { fix: 'Add "healthShareUsageDescription" under "watchos" in wear.config.json.' },
  )

  it('says which command stopped, why, and the fix, in a terminal', () => {
    expect(failureLines(['sync', 'watchos'], error, mono)).toEqual([
      '✖  \x1b[1mwear sync stopped\x1b[22m',
      '',
      '   capabilities.health is true, so watchos.healthShareUsageDescription is required.',
      '',
      '   \x1b[1mFix\x1b[22m  Add "healthShareUsageDescription" under "watchos" in wear.config.json.',
    ])
    expect(failureLines([], new Error('one\ntwo'), mono)).toEqual([
      '✖  \x1b[1mwear stopped\x1b[22m',
      '',
      '   one',
      '   two',
    ])
  })

  it('is a status word and the message in a CI log, with the fix on its own line', () => {
    expect(failureLines(['sync'], error, plain)).toEqual([
      'error   capabilities.health is true, so watchos.healthShareUsageDescription is required.',
      'fix     Add "healthShareUsageDescription" under "watchos" in wear.config.json.',
    ])
    expect(failureLines(['run'], 'text', plain)).toEqual(['error   text'])
  })
})
