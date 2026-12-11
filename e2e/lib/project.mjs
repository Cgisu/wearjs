// A scratch project on disk, and `wear dev` running against it.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { cliBin, repoRoot, requireBuilt, sleep, waitFor } from './env.mjs'

/** Workspace packages each example imports, by the name the project resolves. */
const BASE_LINKS = {
  core: 'packages/core',
  wearx: 'packages/wearx',
  ui: 'packages/ui',
  'plugin-haptics': 'packages/plugins/haptics',
  'plugin-storage': 'packages/plugins/storage',
}
const EXAMPLES = {
  workouts: { entry: 'app/app.js', links: BASE_LINKS },
  tempo: {
    entry: 'app/app.ts',
    links: {
      ...BASE_LINKS,
      'plugin-health': 'packages/plugins/health',
      'plugin-speech': 'packages/plugins/speech',
      'plugin-sessions': 'packages/plugins/sessions',
      'plugin-sign-in': 'packages/plugins/sign-in',
      'plugin-secure-storage': 'packages/plugins/secure-storage',
    },
  },
}

/**
 * The source of the workouts example with `open` on its detail screen, so an
 * open request can reach it (`{ workout: '<id>' }`). Throws when the example
 * no longer has the text the edit replaces.
 */
export function openOnDetail(source) {
  const edits = [
    [
      '    detail: ({ params, back }) => {',
      "    detail: { open: raw => (typeof raw.workout === 'string' ? { workout: raw.workout } : undefined), render: ({ params, back }) => {",
    ],
    ['      })\n    },\n  },\n})\n\napp.start()', '      })\n    } },\n  },\n})\n\napp.start()'],
  ]
  return edits.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw new Error(`the workouts example has no "${from.trim()}"`)
    return text.replace(from, to)
  }, source)
}

/**
 * Copy an example (`examples/workouts` unless `example` names another) into
 * the OS temp directory and make the workspace packages resolvable from it
 * with symlinks (their built `dist` is what the bundler reads). Edits made by
 * a check stay in the copy. `links` adds workspace packages the example does
 * not import, for a check that edits the app to use them
 * (`{ 'plugin-notifications': 'packages/plugins/notifications' }`).
 */
export function createProject({ example = 'workouts', links = {} } = {}) {
  const spec = EXAMPLES[example]
  if (!spec) throw new Error(`No example named "${example}" (${Object.keys(EXAMPLES).join(', ')})`)
  requireBuilt()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-e2e-project-'))
  fs.cpSync(path.join(repoRoot, 'examples', example), dir, {
    recursive: true,
    filter: source => !/(README\.md|node_modules|\.spec\.ts)$/.test(source),
  })
  const scope = path.join(dir, 'node_modules', '@wearjs')
  fs.mkdirSync(scope, { recursive: true })
  for (const [name, from] of Object.entries({ ...spec.links, ...links })) {
    fs.symlinkSync(path.join(repoRoot, from), path.join(scope, name), 'dir')
  }
  const appFile = path.join(dir, spec.entry)
  return {
    dir,
    appFile,
    /** Rewrite the app entry; the original text is restored by `restore()`. */
    edit(transform) {
      const original = fs.readFileSync(appFile, 'utf8')
      const next = transform(original)
      if (next === original)
        throw new Error(`the edit did not change ${spec.entry} (the example may have changed)`)
      fs.writeFileSync(appFile, next)
    },
    original: fs.readFileSync(appFile, 'utf8'),
    /**
     * The shell fingerprint a development build of this project carries for
     * `platform`, computed by the built CLI as `wear dev` computes it.
     */
    shellFingerprint(platform) {
      const require = createRequire(import.meta.url)
      const { projectShellFingerprint } = require(
        path.join(repoRoot, 'packages/cli/dist/commands/dev-fingerprint.js'),
      )
      return projectShellFingerprint(dir, platform)
    },
    restore() {
      fs.writeFileSync(appFile, this.original)
    },
    remove() {
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

/**
 * Start `wear dev` on a port the OS picks (`--port 0`) in `project.dir`, and
 * read the lines it prints. Resolves once the page URL line has appeared.
 */
export async function startDev(project, args = []) {
  const child = spawn(process.execPath, [cliBin, 'dev', '--port', '0', ...args], {
    cwd: project.dir,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => (output += chunk))
  child.stderr.on('data', chunk => (output += chunk))
  let exited
  child.once('exit', (code, signal) => {
    exited = { code, signal }
  })
  const line = pattern => {
    const found = new RegExp(pattern, 'm').exec(output)
    return found ?? undefined
  }
  const stop = async () => {
    if (exited) return
    child.kill('SIGINT')
    const ended = await Promise.race([
      new Promise(resolve => child.once('exit', () => resolve(true))),
      sleep(5000).then(() => false), // bounded wait for the server to leave; its exit is the only signal
    ])
    if (!ended) child.kill('SIGKILL')
  }
  try {
    const page = await waitFor(
      () => {
        if (exited) throw new Error(`wear dev exited (${JSON.stringify(exited)}):\n${output}`)
        return line('wear dev: (http://\\S+)')
      },
      'wear dev to print its URL',
      { timeout: 30000 },
    )
    // The other lines follow the URL line, possibly in a later chunk: wait for
    // the ones the options ask for, so a test never reads them too early.
    const wanted = [
      ['--embed', 'embed: (http://\\S+)'],
      ['--devices', 'device: (http://\\S+) (\\S+)'],
    ].filter(([flag]) => args.includes(flag))
    for (const [flag, pattern] of wanted) {
      await waitFor(
        () => {
          if (exited) throw new Error(`wear dev exited (${JSON.stringify(exited)}):\n${output}`)
          return line(pattern)
        },
        `wear dev ${flag} to print its line`,
        { timeout: 15000 },
      )
    }
    const embed = line('embed: (http://\\S+)')
    const device = line('device: (http://\\S+) (\\S+)')
    return {
      url: page[1],
      embedUrl: embed?.[1],
      device: device ? { base: device[1], token: device[2] } : undefined,
      get output() {
        return output
      },
      /** Wait for a line of terminal output that matches. */
      waitForOutput: (pattern, description, timeout = 15000) =>
        waitFor(() => new RegExp(pattern).test(output), description, { timeout }),
      stop,
    }
  } catch (error) {
    await stop()
    throw error
  }
}
