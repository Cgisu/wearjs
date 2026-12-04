import * as fs from 'fs'
import * as path from 'path'
import { buildProgram } from './index'
import { TILE_COMMANDS, leadLines } from './lead'
import type { Terminal } from './banner'

const tty: Terminal = { isTTY: true, columns: 80, env: { LANG: 'en_US.UTF-8' } }
const pipe: Terminal = { isTTY: false, env: {} }

describe('the first lines of wear', () => {
  it('are the banner for init', () => {
    const lines = leadLines(['init', 'My App', 'com.example.app'], tty, '0.2.0')
    expect(lines).toHaveLength(12)
    expect(lines[0]).toContain('▄██████▄')
    expect(leadLines(['init', 'A', 'com.a.b'], pipe, '0.2.0')).toEqual(['wear.js 0.2.0'])
  })

  it('are the name tile for the everyday commands', () => {
    expect(leadLines(['doctor'], tty, '0.2.0')).toEqual([
      ' \x1b[1;30;42m wear \x1b[0m \x1b[1mdoctor\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '',
    ])
    expect(leadLines(['sync', 'wearos'], pipe, '0.2.0')).toEqual(['wear sync 0.2.0'])
    expect(leadLines(['--no-banner', 'dev'], tty, '0.2.0')).toEqual([
      '\x1b[1mwear dev\x1b[22m  \x1b[2m0.2.0\x1b[22m',
      '',
    ])
  })

  it('are nothing for machine-read output, the help, the version and unknown commands', () => {
    for (const argv of [
      ['doctor', '--json'],
      ['devices', '--json'],
      ['sync', '--check', '--json'],
      ['--version'],
      ['-V'],
      ['--help'],
      ['dev', '-h'],
      ['help', 'dev'],
      ['nonsense'],
      [],
    ]) {
      expect({ argv, lines: leadLines(argv, tty, '0.2.0') }).toEqual({ argv, lines: [] })
    }
  })

  it('know every command of the program', () => {
    const names = buildProgram().commands.map(command => command.name())
    expect([...TILE_COMMANDS, 'init'].sort()).toEqual([...names].sort())
  })

  it('are printed by the bin before the entry point is loaded', () => {
    const wear = fs.readFileSync(path.join(__dirname, '..', 'bin', 'wear.js'), 'utf8')
    expect(wear.indexOf("require('../dist/lead.js')")).toBeGreaterThan(-1)
    expect(wear.indexOf("require('../dist/lead.js')")).toBeLessThan(
      wear.indexOf("require('../dist/index.js')"),
    )
  })
})
