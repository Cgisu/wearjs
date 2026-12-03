import { configDiagnostics, parseDoctor, SCHEMA_REPORTED_IDS } from './findings'
import type { ConfigFinding } from './findings'
import type { RunResult } from './devices'
import { readJsonOutput } from './output'

const finding = (over: Partial<ConfigFinding> = {}): ConfigFinding => ({
  id: 'network-allow-missing',
  level: 'warning',
  message: 'network.allow is not set, so release builds can reach any HTTPS host.',
  fix: 'List the hosts the app uses in "network.allow" in wear.config.json.',
  path: ['network', 'allow'],
  ...over,
})
const output = (config: unknown, code = 0): RunResult => ({
  code,
  stdout: `${JSON.stringify({ tools: [{ platform: 'node', ok: true }], config })}\n`,
  stderr: '',
})

describe('readJsonOutput', () => {
  it('reads JSON at any exit code', () => {
    expect(readJsonOutput({ code: 1, stdout: '[1]', stderr: 'x' }, 'wear x')).toEqual({
      ok: true,
      value: [1],
    })
  })

  it('reads the last line when something is printed before the JSON', () => {
    expect(readJsonOutput({ code: 0, stdout: 'banner\n{"a":1}\n', stderr: '' }, 'wear x')).toEqual({
      ok: true,
      value: { a: 1 },
    })
  })

  it('reports a CLI that cannot start, a timeout, an exit and text that is not JSON', () => {
    const missing = readJsonOutput({ code: null, stdout: '', stderr: '', error: 'ENOENT' }, 'w')
    expect(missing.ok === false && missing.message).toMatch(/ENOENT.*wearjs\.cliCommand/)
    expect(
      readJsonOutput({ code: null, stdout: '', stderr: '', error: 'timed out after 60 s' }, 'w x'),
    ).toEqual({ ok: false, message: 'w x timed out after 60 s.' })
    expect(
      readJsonOutput(
        { code: 1, stdout: '', stderr: "error: unknown option '--check'\nmore" },
        'wear sync --check --json',
      ),
    ).toEqual({
      ok: false,
      message: "wear sync --check --json exited with code 1: error: unknown option '--check'",
    })
    expect(readJsonOutput({ code: 0, stdout: 'Need to install', stderr: '' }, 'w')).toEqual({
      ok: false,
      message: 'w printed output that is not valid JSON.',
    })
  })
})

describe('parseDoctor', () => {
  it('reads the configuration findings and leaves the tools out', () => {
    expect(parseDoctor(output([finding()]))).toEqual({ ok: true, findings: [finding()] })
  })

  it('accepts exit code 1, which a problem finding gives', () => {
    const problem = finding({ id: 'config-invalid', level: 'problem', path: undefined })
    expect(parseDoctor(output([problem], 1))).toEqual({ ok: true, findings: [problem] })
  })

  it('accepts findings without a path, as an older CLI prints them', () => {
    const { path, ...withoutPath } = finding()
    expect(path).toBeDefined()
    expect(parseDoctor(output([withoutPath]))).toEqual({ ok: true, findings: [withoutPath] })
  })

  it('leaves out a level it does not know', () => {
    expect(parseDoctor(output([finding({ level: 'hint' as never }), finding()]))).toEqual({
      ok: true,
      findings: [finding()],
    })
  })

  it('reports another shape as one message', () => {
    expect(parseDoctor({ code: 0, stdout: '[]', stderr: '' })).toEqual({
      ok: false,
      message: 'wear doctor --json did not print { tools, config }.',
    })
    expect(parseDoctor({ code: 0, stdout: 'null', stderr: '' }).ok).toBe(false)
    expect(parseDoctor(output([{ id: 'x' }])).ok).toBe(false)
    expect(parseDoctor(output([finding({ path: [{}] as never })])).ok).toBe(false)
  })
})

describe('configDiagnostics', () => {
  const text = '{\n  "appId": "com.example.app",\n  "network": { "allow": [] }\n}\n'

  it('places each finding at its key with its severity, message, fix and id', () => {
    expect(configDiagnostics([finding()], text)).toEqual([
      {
        range: { start: { line: 2, character: 15 }, end: { line: 2, character: 22 } },
        severity: 'warning',
        message:
          'network.allow is not set, so release builds can reach any HTTPS host.\nfix: List the hosts the app uses in "network.allow" in wear.config.json.',
        code: 'network-allow-missing',
      },
    ])
  })

  it('maps problem, warning and note to error, warning and information', () => {
    const levels = (['problem', 'warning', 'note'] as const).map(
      level => configDiagnostics([finding({ level })], text)[0].severity,
    )
    expect(levels).toEqual(['error', 'warning', 'information'])
  })

  it('puts a finding without a path, or with an absent key, on the first line', () => {
    const firstLine = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
    expect(configDiagnostics([finding({ path: undefined })], text)[0].range).toEqual(firstLine)
    expect(configDiagnostics([finding({ path: ['icon'] })], text)[0].range).toEqual(firstLine)
  })

  it('leaves out what the schema reports, and config-invalid for text that is not JSON', () => {
    expect(SCHEMA_REPORTED_IDS).toEqual(['unknown-config-key'])
    expect(configDiagnostics([finding({ id: 'unknown-config-key' })], text)).toEqual([])
    const invalid = finding({ id: 'config-invalid', level: 'problem', path: undefined })
    expect(configDiagnostics([invalid], '{ "appId": ')).toEqual([])
    expect(configDiagnostics([invalid], '[]')).toHaveLength(1)
  })
})
