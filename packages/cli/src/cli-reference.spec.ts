import * as fs from 'fs'
import * as path from 'path'
import { renderCliReference } from './cli-reference'
import { renderConfigReference } from './config-spec'
import { buildProgram } from './index'

const referencePath = path.join(__dirname, '..', 'REFERENCE.md')

const SECTIONS = [
  { name: 'commands', render: renderCliReference },
  { name: 'config', render: renderConfigReference },
]

describe('generated reference in REFERENCE.md', () => {
  it.each(SECTIONS)(
    '$name section matches (UPDATE_REFERENCE=1 rewrites it)',
    ({ name, render }) => {
      const start = `<!-- ${name}:start -->`
      const end = `<!-- ${name}:end -->`
      const file = fs.readFileSync(referencePath, 'utf8')
      const from = file.indexOf(start)
      const to = file.indexOf(end)
      expect(from).toBeGreaterThanOrEqual(0)
      expect(to).toBeGreaterThan(from)

      const section = `${start}\n\n${render()}\n\n${end}`
      const current = file.slice(from, to + end.length)
      if (process.env.UPDATE_REFERENCE === '1') {
        fs.writeFileSync(
          referencePath,
          file.replace(current, () => section),
        )
        return
      }
      expect(current).toBe(section)
    },
  )
})

describe('generated CLI reference', () => {
  const reference = renderCliReference()

  it('lists every registered command with its arguments and options', () => {
    const program = buildProgram()
    expect(program.commands.length).toBeGreaterThan(0)
    for (const command of program.commands) {
      expect(reference).toContain(`### \`wear ${command.name()}`)
      for (const argument of command.registeredArguments) {
        expect(reference).toContain(argument.description.replace(/\|/g, '\\|'))
      }
      for (const option of command.options) {
        expect(reference).toContain(option.flags)
      }
    }
  })

  it('shows defaults and escapes the table separator', () => {
    expect(reference).toContain('`--app-dir <dir>` | `app`')
    expect(reference).toContain('`--port <n>`')
    expect(reference).toContain('`5180`')
    expect(reference).toContain('watchos \\| wearos')
    expect(reference).toContain('### Global options')
    expect(reference).toContain('`-V, --version`')
  })
})
