import * as fs from 'fs'
import * as path from 'path'
import { parse } from 'yaml'
import { BACKGROUND_MODE_KEYS } from './plugins/background-modes'

/**
 * The security steps of the repository's workflows (SECURITY.md, controls 6
 * and 7), read from the parsed files: the dependency audit and the engine
 * checks run as written, with nothing that turns their failure into a pass,
 * the release publishes after the online engine check, with provenance from
 * a public repository and a check of it on every published package, only the
 * publishing job and the site's deployment may request an OIDC token, and
 * only the job that makes the release's page may write to the repository.
 * The page's and the deployment's jobs run no installed package.
 */

interface Step {
  name?: string
  run?: string
  uses?: string
  with?: Record<string, unknown>
  env?: Record<string, unknown>
  if?: unknown
  'continue-on-error'?: unknown
}

interface Job {
  permissions?: Record<string, string> | string
  steps?: Step[]
  uses?: string
  needs?: string | string[]
  if?: unknown
  'continue-on-error'?: unknown
}

interface Workflow {
  on: Record<string, unknown>
  permissions?: Record<string, string> | string
  jobs: Record<string, Job>
}

const WORKFLOWS = path.resolve(__dirname, '../../../.github/workflows')

const read = (name: string): Workflow =>
  parse(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8')) as Workflow

const workflows: Record<string, Workflow> = Object.fromEntries(
  fs
    .readdirSync(WORKFLOWS)
    .filter(file => /\.ya?ml$/.test(file))
    .sort()
    .map(file => [file, read(file)]),
)

/** The one step of a job whose `run` is exactly this command. */
const stepRunning = (job: Job, command: string): { step: Step; index: number } => {
  const steps = job.steps ?? []
  const found = steps.flatMap((step, index) => (step.run === command ? [{ step, index }] : []))
  expect(found).toHaveLength(1)
  return found[0]
}

/** A step or a job that cannot be skipped and whose failure fails the run. */
const expectBinding = (item: Step | Job): void => {
  expect(item.if).toBeUndefined()
  expect(item['continue-on-error']).toBeUndefined()
}

/** The jobs with a write scope; each one's permissions are checked in full below. */
const MAY_WRITE = [
  'release.yml publish',
  'release.yml release-page',
  'release.yml site',
  'site.yml deploy',
]

const CURRENCY = 'node packages/cli/scripts/engine-currency.mjs'

describe('the workflows', () => {
  it('are the CI, the weekly engine comparison, the release and the site', () => {
    expect(Object.keys(workflows)).toEqual([
      'ci.yml',
      'engine-currency.yml',
      'release.yml',
      'site.yml',
    ])
  })

  it('grant read access to the contents at the top, and nothing at the top of the release and the site', () => {
    expect(workflows['ci.yml'].permissions).toEqual({ contents: 'read' })
    expect(workflows['engine-currency.yml'].permissions).toEqual({ contents: 'read' })
    expect(workflows['release.yml'].permissions).toEqual({})
    expect(workflows['site.yml'].permissions).toEqual({})
  })

  it('let only publishing and deploying jobs request an OIDC token, and only the release page job write', () => {
    const withToken = Object.entries(workflows).flatMap(([file, workflow]) => [
      ...(typeof workflow.permissions === 'object' && 'id-token' in workflow.permissions
        ? [`${file} (top level)`]
        : []),
      ...Object.entries(workflow.jobs)
        .filter(([, job]) => typeof job.permissions === 'object' && 'id-token' in job.permissions)
        .map(([name]) => `${file} ${name}`),
    ])
    // `site` calls site.yml, whose deployment is the one job that uses the token.
    expect(withToken).toEqual(['release.yml publish', 'release.yml site', 'site.yml deploy'])
    // A job's own permissions only read: `write-all`, or any write scope,
    // would grant `id-token: write` and more without naming it.
    const writing = Object.entries(workflows).flatMap(([file, workflow]) =>
      Object.entries(workflow.jobs)
        .filter(([name]) => !MAY_WRITE.includes(`${file} ${name}`))
        .filter(
          ([, job]) =>
            job.permissions !== undefined &&
            (typeof job.permissions !== 'object' ||
              Object.values(job.permissions).some(level => level !== 'read' && level !== 'none')),
        )
        .map(([name]) => `${file} ${name}`),
    )
    expect(writing).toEqual([])
    expect(workflows['release.yml'].jobs.publish.permissions).toEqual({
      actions: 'read',
      contents: 'read',
      'id-token': 'write',
    })
    expect(workflows['release.yml'].jobs['release-page'].permissions).toEqual({
      actions: 'read',
      contents: 'write',
    })
    const site = { pages: 'write', 'id-token': 'write' }
    expect(workflows['site.yml'].jobs.deploy.permissions).toEqual(site)
    expect(workflows['release.yml'].jobs.site.permissions).toEqual({ contents: 'read', ...site })
    // Every job states its permissions; the called CI workflow reads the contents only.
    for (const job of ['release.yml', 'site.yml'].flatMap(file =>
      Object.values(workflows[file].jobs),
    )) {
      expect(job.permissions).toBeDefined()
    }
    expect(workflows['release.yml'].jobs.ci.permissions).toEqual({ contents: 'read' })
  })

  it('fail a CI run on a known vulnerability of a production dependency, and on engine records that disagree', () => {
    const lane = workflows['ci.yml'].jobs.test
    expectBinding(lane)
    for (const command of [
      'pnpm audit --prod',
      'node scripts/audit-bundled.mjs',
      `${CURRENCY} --offline`,
    ]) {
      expectBinding(stepRunning(lane, command).step)
    }
  })

  it('run the tests that need the built packages after the build', () => {
    const steps = workflows['ci.yml'].jobs.test.steps ?? []
    const at = (text: string): number => steps.findIndex(step => step.run?.includes(text))
    for (const spec of [
      'packages/cli/src/testing/to-scenario-roundtrip.spec.ts',
      'docs/home-example.spec.ts',
    ]) {
      expect(fs.existsSync(path.join(WORKFLOWS, '../..', spec)), spec).toBe(true)
      expect(at(spec), spec).toBeGreaterThan(at('pnpm build'))
      expectBinding(steps[at(spec)])
    }
  })

  it('free disk space before the emulator starts', () => {
    const steps = workflows['ci.yml'].jobs['wearos-interaction'].steps ?? []
    const freed = steps.findIndex(step => step.run?.includes('rm -rf /usr/share/dotnet'))
    const emulator = steps.findIndex(step => step.uses?.includes('android-emulator-runner'))
    expect(freed).toBeGreaterThan(-1)
    expect(freed).toBeLessThan(emulator)
  })

  it('compare the engines with their upstream releases weekly', () => {
    const workflow = workflows['engine-currency.yml']
    expect(workflow.on).toHaveProperty('schedule')
    const check = workflow.jobs.check
    expectBinding(check)
    expectBinding(stepRunning(check, CURRENCY).step)
  })

  it('boot the watch simulator and wait for it before every xcodebuild test', () => {
    const tests = Object.values(workflows).flatMap(workflow =>
      Object.values(workflow.jobs).flatMap(job =>
        (job.steps ?? []).filter(step => /\bxcodebuild test\b/.test(step.run ?? '')),
      ),
    )
    expect(tests.length).toBeGreaterThan(0)
    for (const step of tests) {
      const run = step.run ?? ''
      const boot = run.indexOf('xcrun simctl bootstatus "$UDID" -b')
      expect(boot).toBeGreaterThan(-1)
      expect(boot).toBeLessThan(run.indexOf('xcodebuild test'))
    }
  })

  it('rebuild the Wear OS engine with the Linux and the macOS build of the NDK', () => {
    const job = workflows['ci.yml'].jobs['wearos-engine'] as Job & {
      strategy?: { matrix?: { os?: string[] } }
    }
    expect(job.strategy?.matrix?.os).toEqual(['ubuntu-latest', 'macos-26'])
    expectBinding(
      stepRunning(
        job,
        'node packages/cli/scripts/build-wearos-engine.mjs --check --out "$RUNNER_TEMP/wearos-engine"',
      ).step,
    )
  })

  it('archive the starter and the project with every capability with the SDK of the watch', () => {
    const job = workflows['ci.yml'].jobs['watchos-shell']
    const steps = job.steps ?? []
    const at = (text: string): number => steps.findIndex(step => step.run?.includes(text))
    const archive = at('.github/fixtures/store-archive-watchos.sh')
    expect(archive).toBeGreaterThan(-1)
    expectBinding(steps[archive])
    expect(steps[archive].run).toContain('for project in /tmp/smoke /tmp/allcaps; do')
    // The projects exist and XcodeGen is installed by then.
    for (const earlier of [
      'mkdir -p /tmp/smoke',
      'mkdir -p /tmp/allcaps',
      'brew install xcodegen',
    ]) {
      expect(at(earlier)).toBeGreaterThan(-1)
      expect(at(earlier)).toBeLessThan(archive)
    }
  })

  it('check the background modes of the archive against the table of the generator', () => {
    const script = fs.readFileSync(
      path.resolve(WORKFLOWS, '../fixtures/store-archive-watchos.sh'),
      'utf8',
    )
    for (const key of ['WKBackgroundModes', 'UIBackgroundModes']) {
      const listed = new RegExp(
        `\\$\\(modes ${key}\\); do\\n\\s+case \\$mode in\\n\\s+(.+)\\) ;;`,
      ).exec(script)?.[1]
      expect(listed?.split(' | ')).toEqual(
        Object.keys(BACKGROUND_MODE_KEYS).filter(mode => BACKGROUND_MODE_KEYS[mode] === key),
      )
    }
  })

  it('set up the Android SDK with packages the SDK repository serves', () => {
    const setups = Object.values(workflows).flatMap(workflow =>
      Object.values(workflow.jobs).flatMap(job =>
        (job.steps ?? []).filter(step => step.uses?.startsWith('android-actions/setup-android@')),
      ),
    )
    expect(setups.length).toBeGreaterThan(0)
    for (const step of setups) {
      const packages = String(step.with?.packages ?? '')
      expect(packages.split(/\s+/)).toEqual(['platform-tools'])
    }
  })

  it('publish after the whole CI and the online engine comparison', () => {
    const release = workflows['release.yml']
    expect(release.on).toEqual({ push: { tags: ['v*'] } })
    expect(release.jobs.ci.uses).toBe('./.github/workflows/ci.yml')
    const publish = release.jobs.publish
    expect(publish.needs).toEqual(['ci', 'release-files'])
    expectBinding(publish)
    // Every step runs, but the stage tag of a prerelease, which only a
    // prerelease has.
    const stage = (publish.steps ?? []).filter(step => /\bnpm dist-tag add\b/.test(step.run ?? ''))
    expect(stage).toHaveLength(1)
    expect(stage[0].if).toBe("steps.release.outputs.stage-tag != ''")
    expect(stage[0]['continue-on-error']).toBeUndefined()
    for (const step of publish.steps ?? []) if (step !== stage[0]) expectBinding(step)

    // The first Node 24 release whose npm changes dist-tags with a trusted
    // publisher; with an earlier one the tags fail after the publish.
    const node = (publish.steps ?? []).find(step => step.uses?.startsWith('actions/setup-node@'))
    expect(node?.with?.['node-version']).toBe('^24.23.0')

    const currency = stepRunning(publish, CURRENCY)
    const publishing = (publish.steps ?? []).flatMap((step, index) =>
      /\bpublish\b/.test(step.run ?? '') ? [{ step, index }] : [],
    )
    expect(publishing).toHaveLength(1)
    expect(currency.index).toBeLessThan(publishing[0].index)
    expect(publishing[0].step.run).toBe(
      'node scripts/publish-packages.mjs packed "$VERSION" "$DIST_TAG" $PACKAGES',
    )
    expect(publishing[0].step.env?.DIST_TAG).toBe('${{ steps.release.outputs.dist-tag }}')
    // npm reads the setting from the environment, on for a public repository
    // only: the registry records no provenance for a private one.
    expect(publishing[0].step.env?.NPM_CONFIG_PROVENANCE).toBe(
      "${{ github.event.repository.visibility == 'public' }}",
    )
    // The last step checks that every published package carries it.
    const provenance = stepRunning(
      publish,
      'node scripts/provenance.mjs "$VISIBILITY" "$VERSION" $PACKAGES',
    )
    expect(provenance.step.env?.VISIBILITY).toBe('${{ github.event.repository.visibility }}')
    expect(provenance.index).toBe((publish.steps ?? []).length - 1)
    // The stage tag goes on the published version, after the publish.
    expect((publish.steps ?? []).indexOf(stage[0])).toBeGreaterThan(publishing[0].index)
    // `latest` moves only after the publish, and only through the script that keeps a release there.
    const latest = stepRunning(publish, 'node scripts/latest-tag.mjs "$VERSION" $PACKAGES')
    expect(latest.index).toBeGreaterThan(publishing[0].index)
    expect((publish.steps ?? []).filter(step => /\blatest$/m.test(step.run ?? ''))).toEqual([])
    // The online comparison, not the records alone.
    expect((publish.steps ?? []).some(step => /--offline/.test(step.run ?? ''))).toBe(false)
  })

  it('pack the packages in a job that only reads, and run no installed package in the one that publishes', () => {
    const { 'release-files': files, publish } = workflows['release.yml'].jobs
    const steps = files.steps ?? []
    const pack = steps.findIndex(step => step.run?.includes('pnpm --filter "$name" pack'))
    expect(pack).toBeGreaterThan(stepRunning(files, 'pnpm build').index)
    expect(steps[pack].env).toEqual({ PACKAGES: '${{ steps.release.outputs.packages }}' })
    expect(steps[pack + 1].uses).toMatch(/^actions\/upload-artifact@/)
    expect(steps[pack + 1].with).toEqual({
      name: 'npm-packages',
      path: 'packed/',
      'if-no-files-found': 'error',
    })
    expect(JSON.stringify(files)).not.toContain('secrets.')

    const download = stepRunning(
      publish,
      'gh run download "$GITHUB_RUN_ID" --name npm-packages --dir packed',
    )
    const publishing = stepRunning(
      publish,
      'node scripts/publish-packages.mjs packed "$VERSION" "$DIST_TAG" $PACKAGES',
    )
    expect(download.index).toBeLessThan(publishing.index)
    // No install, no build, and no cache of either from another job.
    for (const step of publish.steps ?? []) {
      expect(step.run ?? '').not.toMatch(/\b(?:pnpm|npx|npm (?:ci|install|run|exec))\b/)
      expect(step.with ?? {}).not.toHaveProperty('cache')
    }
  })

  it('make the page of a release from files that were ready before the publish', () => {
    const { 'release-files': files, 'release-page': page } = workflows['release.yml'].jobs
    expect(files.needs).toBe('ci')
    expect(files.permissions).toEqual({ contents: 'read' })
    expectBinding(files)
    for (const step of files.steps ?? []) expectBinding(step)
    stepRunning(files, 'node scripts/release-notes.mjs "$GITHUB_REF_NAME" release/notes.md')
    stepRunning(files, 'pnpm --filter wearjs-vscode package')
    const upload = (files.steps ?? []).find(step =>
      step.uses?.startsWith('actions/upload-artifact@'),
    )
    expect(upload?.with).toEqual({
      name: 'release-files',
      path: 'release/',
      'if-no-files-found': 'error',
    })

    expect(page.needs).toBe('publish')
    expectBinding(page)
    // The token that writes to the repository meets no code of a dependency.
    expect(page.steps).toHaveLength(2)
    for (const step of page.steps ?? []) {
      expectBinding(step)
      expect(step.uses).toBeUndefined()
      expect(step.run).toContain('gh r')
      expect(step.run).not.toMatch(/\b(?:node|npm|npx|pnpm)\b/)
    }
    const create = page.steps?.[1].run ?? ''
    expect(create).toContain('*-*) kind=--prerelease ;;')
    expect(create).toContain('--verify-tag "$kind"')
    expect(create).toContain('--notes-file release/notes.md')
  })
  it('put the site of a release online after the publish, from a job that runs no installed package', () => {
    const { site, 'release-page': page } = workflows['release.yml'].jobs
    expect(site.uses).toBe('./.github/workflows/site.yml')
    expect(site.needs).toBe('publish')
    // A prerelease leaves the site of the last release.
    expect(site.if).toBe("${{ !contains(github.ref_name, '-') }}")
    expect(page.needs).toBe('publish')

    const workflow = workflows['site.yml']
    expect(Object.keys(workflow.on)).toEqual(['workflow_call', 'workflow_dispatch'])
    const { build, deploy } = workflow.jobs
    expect(build.permissions).toEqual({ contents: 'read' })
    for (const job of [build, deploy]) {
      expectBinding(job)
      for (const step of job.steps ?? []) expectBinding(step)
    }
    stepRunning(build, 'pnpm install --frozen-lockfile')
    stepRunning(build, 'pnpm docs:build')
    expect(deploy.needs).toBe('build')
    expect(deploy.steps).toHaveLength(1)
    expect(deploy.steps?.[0].uses).toMatch(/^actions\/deploy-pages@/)
  })

  it('name every action by a commit', () => {
    const actions = Object.values(workflows).flatMap(workflow =>
      Object.values(workflow.jobs).flatMap(job =>
        (job.steps ?? []).flatMap(step => (step.uses ? [step.uses] : [])),
      ),
    )
    expect(actions.length).toBeGreaterThan(0)
    for (const action of actions) expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/)
  })
})
