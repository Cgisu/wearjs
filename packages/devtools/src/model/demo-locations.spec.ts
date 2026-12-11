import * as fs from 'fs'
import * as path from 'path'
import type { DevtoolsEvent } from '@wearjs/core/devtools'

const ROOT = path.resolve(__dirname, '..', '..', '..', '..')
const FIXTURE = path.join(ROOT, 'packages', 'devtools', 'fixtures', 'demo-session.json')

/**
 * The code each recorded frame points at, by function and file. The fixture is
 * regenerated with `UPDATE_REFERENCE=1 npx vitest run --project devtools
 * recorded`; when a source line moves, the failure names the frame that no
 * longer matches.
 */
const EXPECTED: Record<string, string> = {
  'onTap packages/devtools/src/model/recorded.spec.ts': "new Error('workout store is offline')",
  'HandlerRegistry.dispatch packages/ui/src/serialize.ts': 'handler(value)',
  'WearApp.run packages/ui/src/app.ts': 'dispatch(',
  'RenderScheduler.runAction packages/ui/src/scheduler.ts': 'run()',
  'WearApp.dispatch packages/ui/src/app.ts': 'runAction(() => this.run(action))',
  'tap packages/devtools/src/model/recorded.spec.ts': 'act?.({ handlerId',
  'recordSession packages/devtools/src/model/recorded.spec.ts': "tap('Explode')",
  // The spec's own hook and the arrow functions inside the runtime have no
  // name in the stack.
  'packages/devtools/src/model/recorded.spec.ts': 'await recordSession()',
  'packages/ui/src/app.ts': 'run(action))|dispatch(action))',
}

const FRAME = /^\s+at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/

describe('source locations in the demo session', () => {
  const events = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as DevtoolsEvent[]
  const stacks = events.flatMap(event =>
    event.type === 'error' && event.stack ? [event.stack] : [],
  )

  it('records at least one error stack', () => {
    expect(stacks.length).toBeGreaterThan(0)
  })

  it('holds the described code at every recorded line and column', () => {
    const problems: string[] = []
    for (const stack of stacks) {
      for (const text of stack.split('\n').slice(1)) {
        const match = FRAME.exec(text)
        if (!match) {
          problems.push(`unreadable frame: ${text.trim()}`)
          continue
        }
        const [, fn, file, line, column] = match
        const expected = EXPECTED[fn ? `${fn} ${file}` : file]
        if (expected === undefined) {
          problems.push(`no expectation for ${text.trim()}`)
          continue
        }
        const source = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n')[Number(line) - 1]
        const actual = (source ?? '').slice(Number(column) - 1)
        if (!expected.split('|').some(option => actual.startsWith(option))) {
          problems.push(
            `${file}:${line}:${column} holds "${actual.trim()}", expected "${expected}"`,
          )
        }
      }
    }
    expect(problems).toEqual([])
  })
})
