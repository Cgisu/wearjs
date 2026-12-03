import * as path from 'path'
import { describeInvocation } from './cli'
import type { Invocation } from './cli'
import type { RunResult } from './devices'
import { WearDiagnostics } from './diagnostics'
import * as stub from '../test/vscode'

const WS = path.resolve('/ws')
const PROJECT = path.join(WS, 'watch')
const CONFIG = path.join(PROJECT, 'wear.config.json')
const CONFIG_TEXT = '{\n  "appId": "com.example.app",\n  "appDir": "app",\n  "network": {}\n}\n'
const SOURCE = path.join(PROJECT, 'app', 'app.js')
const OTHER = path.join(PROJECT, 'app', 'other.js')

const doctorJson = (config: unknown[], code = 0): RunResult => ({
  code,
  stdout: JSON.stringify({ tools: [], config }),
  stderr: '',
})
const checkJson = (errors: unknown[], warnings: unknown[] = []): RunResult => ({
  code: errors.length > 0 ? 1 : 0,
  stdout: JSON.stringify({ errors, warnings }),
  stderr: '',
})
const ALLOW_MISSING = {
  id: 'network-allow-missing',
  level: 'warning',
  message: 'network.allow is not set.',
  fix: 'List the hosts.',
  path: ['network', 'allow'],
}

const setup = (answers: RunResult[]) => {
  stub.reset()
  stub.state.workspaceFolders = [{ uri: stub.Uri.file(WS), name: 'ws', index: 0 }]
  const runs: { line: string; cwd: string }[] = []
  const logged: string[] = []
  const diagnostics = new WearDiagnostics({
    run: async (invocation: Invocation, cwd: string) => {
      runs.push({ line: describeInvocation(invocation), cwd })
      return answers.shift() ?? { code: null, stdout: '', stderr: '', error: 'no answer' }
    },
    cliSetting: () => 'npx --no -- wear',
    log: line => logged.push(line),
    hasConfig: dir => dir === PROJECT,
    readFile: file => (file === CONFIG ? CONFIG_TEXT : undefined),
    delayMs: 0,
  })
  const [collection] = stub.calls.collections
  const at = (file: string) => collection.get(stub.Uri.file(file))
  const open = (file: string, text = '') => {
    const document = stub.document(file, text)
    stub.listeners.open.forEach(listener => listener(document))
  }
  const save = (file: string, text = '') => {
    const document = stub.document(file, text)
    stub.listeners.save.forEach(listener => listener(document))
  }
  return { diagnostics, collection, runs, logged, at, open, save }
}

describe('configuration diagnostics', () => {
  it('runs wear doctor --json in the project when wear.config.json opens, and places findings', async () => {
    const { diagnostics, collection, runs, at, open } = setup([doctorJson([ALLOW_MISSING])])
    expect(collection.name).toBe('wear')
    open(CONFIG, CONFIG_TEXT)
    await diagnostics.whenIdle()
    expect(runs).toEqual([{ line: '"npx" "--no" "--" "wear" doctor --json', cwd: PROJECT }])
    const [diagnostic] = at(CONFIG) ?? []
    expect(diagnostic).toMatchObject({
      message: 'network.allow is not set.\nfix: List the hosts.',
      severity: stub.DiagnosticSeverity.Warning,
      source: 'wear',
      code: 'network-allow-missing',
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    })
    diagnostics.dispose()
  })

  it('reviews a configuration that is already open, and again on save', async () => {
    const { diagnostics, runs, at, save } = setup([doctorJson([ALLOW_MISSING]), doctorJson([])])
    stub.state.textDocuments = [stub.document(CONFIG, CONFIG_TEXT)]
    diagnostics.start()
    await diagnostics.whenIdle()
    expect(at(CONFIG)).toHaveLength(1)
    save(CONFIG, CONFIG_TEXT)
    await diagnostics.whenIdle()
    expect(runs).toHaveLength(2)
    expect(at(CONFIG)).toEqual([])
    diagnostics.dispose()
  })

  it('accepts the exit code 1 of a problem finding', async () => {
    const invalid = { id: 'config-invalid', level: 'problem', message: 'm', fix: 'f' }
    const { diagnostics, at, open } = setup([doctorJson([invalid], 1)])
    open(CONFIG, CONFIG_TEXT)
    await diagnostics.whenIdle()
    expect(at(CONFIG)?.[0].severity).toBe(stub.DiagnosticSeverity.Error)
    diagnostics.dispose()
  })

  it('runs nothing for a configuration outside the workspace or not on disk', async () => {
    const { diagnostics, runs, open } = setup([])
    open(path.resolve('/elsewhere/wear.config.json'))
    stub.listeners.open.forEach(listener =>
      listener({ uri: stub.Uri.parse('git:/ws/watch/wear.config.json'), getText: () => '' }),
    )
    await diagnostics.whenIdle()
    expect(runs).toEqual([])
    diagnostics.dispose()
  })

  it('stays silent when the CLI is missing: one line in the output channel, however many runs', async () => {
    const missing: RunResult = { code: null, stdout: '', stderr: '', error: 'ENOENT' }
    const { diagnostics, logged, at, open, save } = setup([missing, missing])
    open(CONFIG, CONFIG_TEXT)
    await diagnostics.whenIdle()
    save(CONFIG, CONFIG_TEXT)
    await diagnostics.whenIdle()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatch(/^\[wear\.js\] Could not start the wear CLI \(ENOENT\)/)
    expect(at(CONFIG)).toBeUndefined()
    diagnostics.dispose()
  })
})

describe('bundle diagnostics', () => {
  const syntax = { message: 'Unexpected end of file', file: 'app/other.js', line: 2, column: 1 }

  it('runs wear sync --check --json when an app source file is saved, and places the errors', async () => {
    const { diagnostics, runs, at, save } = setup([checkJson([syntax])])
    save(SOURCE)
    await diagnostics.whenIdle()
    expect(runs).toEqual([{ line: '"npx" "--no" "--" "wear" sync --check --json', cwd: PROJECT }])
    expect(at(OTHER)?.[0]).toMatchObject({
      message: 'Unexpected end of file',
      severity: stub.DiagnosticSeverity.Error,
      range: { start: { line: 1, character: 0 } },
    })
    diagnostics.dispose()
  })

  it('clears the errors when the next run is clean, and keeps the configuration ones', async () => {
    const { diagnostics, at, open, save } = setup([
      doctorJson([ALLOW_MISSING]),
      checkJson([syntax], [{ ...syntax, file: 'app/app.js', message: 'w' }]),
      checkJson([]),
    ])
    open(CONFIG, CONFIG_TEXT)
    await diagnostics.whenIdle()
    save(SOURCE)
    await diagnostics.whenIdle()
    expect(at(OTHER)).toHaveLength(1)
    expect(at(SOURCE)).toHaveLength(1)
    save(OTHER)
    await diagnostics.whenIdle()
    expect(at(OTHER)).toBeUndefined()
    expect(at(SOURCE)).toBeUndefined()
    expect(at(CONFIG)).toHaveLength(1)
    diagnostics.dispose()
  })

  it('logs a problem without a file in the output channel', async () => {
    const { diagnostics, logged, save } = setup([checkJson([{ message: 'Both entries exist.' }])])
    save(SOURCE)
    await diagnostics.whenIdle()
    expect(logged).toEqual(['[wear.js] wear sync --check: error: Both entries exist.'])
    diagnostics.dispose()
  })

  it('ignores files outside the app directory', async () => {
    const { diagnostics, runs, save } = setup([])
    save(path.join(PROJECT, 'README.md'))
    save(path.join(PROJECT, 'scripts', 'x.js'))
    save(path.join(PROJECT, 'app', 'notes.md'))
    save(path.resolve('/elsewhere/app/app.js'))
    await diagnostics.whenIdle()
    expect(runs).toEqual([])
    diagnostics.dispose()
  })

  it('gives a burst of saves one run', async () => {
    const { diagnostics, runs, save } = setup([checkJson([])])
    save(SOURCE)
    save(OTHER)
    save(SOURCE)
    await diagnostics.whenIdle()
    expect(runs).toHaveLength(1)
    diagnostics.dispose()
  })

  it('logs an older CLI without --check once and shows nothing', async () => {
    const older: RunResult = { code: 1, stdout: '', stderr: "error: unknown option '--check'" }
    const { diagnostics, logged, collection, save } = setup([older])
    save(SOURCE)
    await diagnostics.whenIdle()
    expect(logged).toEqual([
      "[wear.js] wear sync --check --json exited with code 1: error: unknown option '--check'",
    ])
    expect(collection.entries.size).toBe(0)
    diagnostics.dispose()
  })
})

describe('workspace trust', () => {
  it('runs nothing in an untrusted workspace', async () => {
    const { diagnostics, runs, open, save } = setup([])
    stub.state.isTrusted = false
    open(CONFIG, CONFIG_TEXT)
    save(CONFIG, CONFIG_TEXT)
    save(SOURCE)
    await diagnostics.whenIdle()
    expect(runs).toEqual([])
    diagnostics.dispose()
  })
})

describe('dispose', () => {
  it('drops a pending run and disposes the collection', async () => {
    const { diagnostics, runs, collection, save } = setup([checkJson([])])
    save(SOURCE)
    diagnostics.dispose()
    await diagnostics.whenIdle()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(runs).toEqual([])
    expect(collection.disposed).toBe(true)
  })
})
