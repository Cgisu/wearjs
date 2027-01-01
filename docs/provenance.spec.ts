import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { isProvenance } from '../scripts/provenance.mjs'

/**
 * `scripts/provenance.mjs`, which the release workflow runs after it
 * publishes: from a public repository every published package carries npm's
 * provenance statement. The spec lives here because no test project collects
 * `scripts/`.
 */
const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'provenance.mjs')
const SLSA = 'https://slsa.dev/provenance/v1'

describe('isProvenance', () => {
  it.each([
    [SLSA, true],
    [`${SLSA}\n`, true],
    ['', false],
    ['https://github.com/npm/attestation/tree/main/specs/publish/v0.1', false],
  ])('%j: %s', (predicate, expected) => {
    expect(isProvenance(predicate)).toBe(expected)
  })
})

// A test that waits for a statement starts up to 31 processes.
describe('the script', { timeout: 30_000 }, () => {
  /**
   * Runs the script with an `npm` whose `view` prints, for each
   * `<name>@<version>`, the next answer of its list (the last one again
   * once the list is used up) and fails for a version it does not know.
   */
  const run = (answers: Record<string, string[]>, args: string[]) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provenance-'))
    const calls = path.join(dir, 'calls')
    fs.writeFileSync(calls, '')
    fs.writeFileSync(
      path.join(dir, 'npm'),
      `#!${process.execPath}
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n')
const answers = ${JSON.stringify(answers)}
const spec = args[1]
if (args[0] !== 'view' || !(spec in answers)) process.exit(1)
const asked = fs.readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').filter(line => line.split(' ')[1] === spec).length
const list = answers[spec]
const answer = list[Math.min(asked, list.length) - 1]
if (answer !== '') console.log(answer)
`,
      { mode: 0o755 },
    )
    const result = spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
        WEAR_PROVENANCE_PAUSE_MS: '1',
      },
    })
    const recorded = fs.readFileSync(calls, 'utf8')
    fs.rmSync(dir, { recursive: true, force: true })
    return { ...result, calls: recorded.split('\n').filter(Boolean) }
  }

  it('passes when every package of a public repository carries the statement', () => {
    const result = run({ 'a@1.0.0': [SLSA], '@s/b@1.0.0': [SLSA] }, [
      'public',
      '1.0.0',
      'a',
      '@s/b',
    ])
    expect(result.status).toBe(0)
    expect(result.calls).toEqual([
      'view a@1.0.0 dist.attestations.provenance.predicateType',
      'view @s/b@1.0.0 dist.attestations.provenance.predicateType',
    ])
    expect(result.stdout).toBe(`a@1.0.0: provenance ${SLSA}\n@s/b@1.0.0: provenance ${SLSA}\n`)
  })

  it('asks again for the packages the registry does not answer for yet', () => {
    const late = [...Array.from({ length: 10 }, () => ''), SLSA]
    const result = run({ 'a@1.0.0': late, 'b@1.0.0': [SLSA], 'c@1.0.0': late }, [
      'public',
      '1.0.0',
      'a',
      'b',
      'c',
    ])
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    // 11 rounds for the late ones, which wait together, and one for the other.
    expect(result.calls).toHaveLength(23)
  })

  it('fails for a package without the statement, after it checked the others', () => {
    const result = run({ 'a@1.0.0': [''], 'b@1.0.0': [SLSA] }, ['public', '1.0.0', 'a', 'b'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('a@1.0.0 carries no provenance statement')
    expect(result.stdout).toBe(`b@1.0.0: provenance ${SLSA}\n`)
    // Thirty rounds for the package without it, one for the other.
    expect(result.calls).toHaveLength(31)
  })

  it('fails for a version the registry does not have', () => {
    const result = run({}, ['public', '1.0.0', 'a'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('a@1.0.0 carries no provenance statement')
  })

  it('passes without asking the registry when the repository is private', () => {
    const result = run({}, ['private', '0.2.0-alpha.2', 'a'])
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('provenance: none, the repository is private\n')
    expect(result.calls).toEqual([])
  })

  it('fails when the visibility of the repository is unknown', () => {
    const result = run({}, ['', '1.0.0', 'a'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('the visibility of the repository is unknown')
    expect(result.calls).toEqual([])
  })

  it('needs a visibility, a version and a package', () => {
    expect(run({}, ['public', '1.0.0']).status).toBe(2)
  })
})
