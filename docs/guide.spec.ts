/**
 * The guide's checks. The Markdown under `docs/` and of the examples is
 * parsed here, and what they claim is run against the packages:
 *
 * - every `js` block whose first line is `// run` is executed and must render
 *   payloads that pass `validatePayload`;
 * - the tutorial's steps run in order, and the last one is the example app;
 * - the example is bundled the way `wear sync` bundles it and evaluated in `vm`;
 * - Tempo runs through `launch()` of `@wearjs/testing/node`;
 * - links, anchors, commands, flags and `wear.config.json` keys must exist;
 * - each plugin's page lists the calls and the events its types declare.
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import * as ts from 'typescript'
import { fakeHost, type HostRequest } from '../test-support/fake-host'
import { ICON_NAMES, NODE_SPECS, validatePayload } from '@wearjs/ui/schema'
import { readSessionFile } from '@wearjs/devtools/model'
import {
  BRIDGE_ERROR_CODES,
  BRIDGE_FAILURES,
  type FailureSpec,
  type FailureTable,
} from '@wearjs/core'
import {
  addPlatform,
  buildProgram,
  initProject,
  specAt,
  syncProject,
  unknownConfigKeys,
  validateConfig,
} from '@wearjs/cli'
import { FLAGS as CREATE_WEAR_FLAGS } from '../packages/create-wear/src'
import { ok, type AnswerRule } from '@wearjs/testing'
import { launch } from '@wearjs/testing/node'
import { MAX_IMAGE_BYTES, MAX_PNG_SIDE, MAX_TOTAL_BYTES } from '../packages/cli/src/assets'

const ROOT = path.resolve(__dirname, '..')
const DOCS = __dirname
const EXAMPLE = path.join(ROOT, 'examples', 'workouts')

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

interface Fence {
  /** Path of the Markdown file relative to the repository. */
  file: string
  /** 1-based line of the opening fence. */
  line: number
  lang: string
  /** Words after the language on the fence line. */
  info: string[]
  code: string
}

interface TextLine {
  line: number
  text: string
}

interface MarkdownFile {
  file: string
  abs: string
  fences: Fence[]
  /** Lines outside fenced blocks. */
  prose: TextLine[]
}

const listFiles = (dir: string, accept: (file: string) => boolean): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.name === 'node_modules'
        ? []
        : entry.isDirectory()
          ? listFiles(path.join(dir, entry.name), accept)
          : accept(path.join(dir, entry.name))
            ? [path.join(dir, entry.name)]
            : [],
    )
    .sort()

function parseMarkdown(abs: string): MarkdownFile {
  const lines = fs.readFileSync(abs, 'utf8').split('\n')
  const fences: Fence[] = []
  const prose: TextLine[] = []
  let open: { marker: string; line: number; lang: string; info: string[]; code: string[] } | null =
    null
  lines.forEach((text, index) => {
    const line = index + 1
    if (open) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(text)
      if (close && close[1][0] === open.marker[0] && close[1].length >= open.marker.length) {
        fences.push({
          file: path.relative(ROOT, abs),
          line: open.line,
          lang: open.lang,
          info: open.info,
          code: open.code.join('\n'),
        })
        open = null
      } else {
        open.code.push(text)
      }
      return
    }
    const start = /^\s*(`{3,}|~{3,})\s*(\S*)\s*(.*)$/.exec(text)
    if (start) {
      open = {
        marker: start[1],
        line,
        lang: start[2],
        info: start[3].split(/\s+/).filter(Boolean),
        code: [],
      }
      return
    }
    prose.push({ line, text })
  })
  if (open) {
    throw new Error(
      `${path.relative(ROOT, abs)}: the fence opened on line ${(open as any).line} never closes`,
    )
  }
  return { file: path.relative(ROOT, abs), abs, fences, prose }
}

const docFiles = listFiles(DOCS, file => file.endsWith('.md'))
const exampleDocs = listFiles(path.join(ROOT, 'examples'), file => file.endsWith('.md'))
const markdown = [...docFiles, ...exampleDocs].map(parseMarkdown)
const allFences = markdown.flatMap(doc => doc.fences)

const fenceId = (fence: Fence): string => `${fence.file}:${fence.line}`

/* ------------------------------------------------------------------ */
/* Running programs                                                    */
/* ------------------------------------------------------------------ */

type Json = any

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) {
    await new Promise<void>(resolve => setImmediate(resolve))
  }
}

/** The injected UI host: records every payload as the bridge would carry it. */
class TestHost {
  payloads: Json[] = []
  private listener?: (action: { handlerId: string; value?: string; renderId?: number }) => void

  render(payload: Json): void {
    this.payloads.push(JSON.parse(JSON.stringify(payload)))
  }

  onAction(listener: (action: { handlerId: string; value?: string; renderId?: number }) => void) {
    this.listener = listener
    return () => {
      this.listener = undefined
    }
  }

  get last(): Json {
    return this.payloads[this.payloads.length - 1]
  }

  /** Send an action the way a shell does, stamped with the render it came from. */
  send(handlerId: string, value?: string): void {
    if (!this.listener) throw new Error('the app has not started')
    this.listener({ handlerId, value, renderId: this.last.renderId })
  }

  /** Send an action stamped with a chosen render id, as a delayed tap would be. */
  sendStamped(handlerId: string, renderId: number): void {
    if (!this.listener) throw new Error('the app has not started')
    this.listener({ handlerId, renderId })
  }

  back(): void {
    this.send('__back')
  }

  /** First node of a type in the last render, searching cards. */
  find(type: string, match: (node: Json) => boolean = () => true): Json {
    const walk = (nodes: Json[]): Json | undefined => {
      for (const node of nodes) {
        if (node.type === type && match(node)) return node
        if (node.type === 'card') {
          const inner = walk(node.body)
          if (inner) return inner
        }
      }
      return undefined
    }
    const found = walk(this.last.screen.body)
    if (!found) throw new Error(`no ${type} node in the last render`)
    return found
  }

  select(itemId: string): void {
    this.send(this.find('list').onSelect, itemId)
  }

  tap(label: string): void {
    this.send(this.find('button', node => node.label === label).onTap)
  }

  flip(label: string): void {
    const node = this.find('toggle', n => n.label === label)
    this.send(node.onChange, String(!node.value))
  }
}

const toCommonJs = (source: string, fileName: string): string =>
  ts.transpileModule(source, {
    fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText

interface Program {
  host: TestHost
  logs: { level: string; text: string }[]
  /** A module of the isolated registry the program runs in, loading it when needed. */
  hostImport: (id: string) => Promise<any>
  /** Exports of a program file, loading it when it has not run yet. */
  load: (file: string) => any
  flush: () => Promise<void>
}

/**
 * Run virtual files as CommonJS in an isolated module registry. Relative
 * imports resolve among the files; everything else resolves to the workspace
 * sources through the test configuration's module aliases. The developer-tools
 * hook is off (`__WEAR_DEV__` is not defined) and plugins use their dev
 * fallbacks.
 */
async function withProgram(
  files: Record<string, string>,
  entry: string,
  body: (program: Program) => Promise<void> | void,
  setup: (program: Program) => Promise<void> | void = () => undefined,
): Promise<void> {
  const host = new TestHost()
  const logs: Program['logs'] = []
  const timers: { handle: any; clear: (handle: any) => void }[] = []
  const track =
    (set: (fn: any, ms?: number) => any, clear: (handle: any) => void) =>
    (fn: any, ms?: number): any => {
      const handle = set(fn, ms)
      timers.push({ handle, clear })
      return handle
    }
  const consoleShim = Object.fromEntries(
    ['log', 'info', 'warn', 'error', 'debug'].map(level => [
      level,
      (...args: unknown[]) => logs.push({ level, text: args.map(String).join(' ') }),
    ]),
  )
  const cache = new Map<string, { exports: any }>()
  // The program's `require` is synchronous and a module of the registry is
  // loaded with an `import`: every module from outside the program that its
  // files require is loaded before it runs.
  const hostModules = new Map<string, any>()
  const hostImport = async (id: string): Promise<any> => {
    if (!hostModules.has(id)) hostModules.set(id, await import(id))
    return hostModules.get(id)
  }
  const hostRequire = (id: string): any => {
    if (!hostModules.has(id)) throw new Error(`${id} was not loaded before the program ran`)
    return hostModules.get(id)
  }

  const load = (file: string): any => {
    const cached = cache.get(file)
    if (cached) return cached.exports
    const source = files[file]
    if (source === undefined) throw new Error(`no such file in the program: ${file}`)
    const module = { exports: {} as any }
    cache.set(file, module)
    const localRequire = (id: string): any => {
      if (!id.startsWith('.')) return hostRequire(id)
      const base = path.posix.join(path.posix.dirname(file), id)
      const resolved = [base, `${base}.js`].find(candidate => files[candidate] !== undefined)
      if (!resolved) throw new Error(`${file}: cannot find "${id}"`)
      return load(resolved)
    }
    const run = new Function(
      'require',
      'module',
      'exports',
      'console',
      'setTimeout',
      'setInterval',
      'clearTimeout',
      'clearInterval',
      'fetch',
      `return (async () => {\n${toCommonJs(source, file)}\n})()`,
    )
    const done = run(
      localRequire,
      module,
      module.exports,
      consoleShim,
      track(setTimeout, clearTimeout),
      track(setInterval, clearInterval),
      clearTimeout,
      clearInterval,
      () => Promise.reject(new Error('fetch is not available in the guide tests')),
    ) as Promise<void>
    pending.push(done)
    return module.exports
  }
  const pending: Promise<void>[] = []
  const program: Program = { host, logs, hostImport, load, flush }

  ;(globalThis as any).__WEAR_HOST__ = host
  try {
    // A module registry of the program's own.
    vi.resetModules()
    for (const [file, source] of Object.entries(files)) {
      const required = toCommonJs(source, file).matchAll(/\brequire\((["'])([^"'.][^"']*)\1\)/g)
      for (const [, , id] of required) await hostImport(id)
    }
    await setup(program)
    load(entry)
    await flush()
    await Promise.all(pending)
    await body(program)
  } finally {
    delete (globalThis as any).__WEAR_HOST__
    for (const { handle, clear } of timers) clear(handle)
  }
}

const assertValidRenders = (host: TestHost): void => {
  expect(host.payloads.length).toBeGreaterThan(0)
  host.payloads.forEach(payload => expect(validatePayload(payload)).toEqual([]))
}

/* ------------------------------------------------------------------ */
/* Executed blocks                                                     */
/* ------------------------------------------------------------------ */

const isFile = (fence: Fence): boolean => fence.info.some(word => word.startsWith('file='))

const runBlocks = allFences.filter(
  fence =>
    fence.file.startsWith('docs') &&
    fence.lang === 'js' &&
    !isFile(fence) &&
    fence.code.split('\n')[0].trim() === '// run',
)

describe('executed blocks', () => {
  it('finds blocks to run', () => {
    expect(runBlocks.length).toBeGreaterThan(0)
  })

  test.each(runBlocks.map(fence => [fenceId(fence), fence] as const))('%s', async (_id, fence) => {
    await withProgram({ 'block.js': fence.code }, 'block.js', ({ host, logs }) => {
      assertValidRenders(host)
      expect(logs.filter(entry => entry.level === 'error')).toEqual([])
      const expected = /^\/\/ expect: (.*)$/m.exec(fence.code.split('\n').slice(-2).join('\n'))
      if (expected) {
        expect(host.last.screen.title).toBe(expected[1])
      }
    })
  })
})

describe('number controls and chips in the guide', () => {
  const example = (title: string): string => {
    const fence = runBlocks.find(block => block.code.includes(`// expect: ${title}`))
    if (!fence) throw new Error(`no run block expects ${title}`)
    return fence.code
  }

  it('moves the slider value through its handler, snapped to the grid', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await withProgram({ 'block.js': example('Slider') }, 'block.js', ({ host }) => {
      expect(host.find('slider').value).toBe(0.3)
      host.send(host.find('slider').onChange, '0.30000000000000004')
      expect(host.find('slider').value).toBe(0.3)
      host.send(host.find('slider').onChange, '0.7')
      expect(host.find('slider').value).toBe(0.7)
      expect(host.find('text', node => node.role === 'caption').value).toBe('Volume 0.7')
      // Text that is not a decimal, and numbers outside the range, change nothing.
      const rendered = host.payloads.length
      host.send(host.find('slider').onChange, 'NaN')
      host.send(host.find('slider').onChange, '2')
      expect(host.payloads.length).toBe(rendered)
      expect(host.find('slider').value).toBe(0.7)
      const reported = errors.mock.calls.map(call => String(call[0]))
      expect(reported).toHaveLength(2)
      expect(reported[0]).toContain('slider action dropped')
    })
    errors.mockRestore()
  })

  it('moves the steppers by their step and keeps them inside their bounds', async () => {
    await withProgram({ 'block.js': example('Stepper') }, 'block.js', ({ host }) => {
      const sets = () => host.find('stepper', node => node.label === 'Sets')
      const weight = () => host.find('stepper', node => node.label === 'Weight')
      host.send(sets().onChange, '4')
      expect(sets().value).toBe(4)
      host.send(weight().onChange, '22.5')
      expect(weight().value).toBe(22.5)
      host.send(weight().onChange, '-17.5')
      expect(weight().value).toBe(-17.5)
      host.send(sets().onChange, '9')
      expect(sets().value).toBe(4)
    })
  })

  it('selects a chip by tapping it', async () => {
    await withProgram({ 'block.js': example('Chip') }, 'block.js', ({ host }) => {
      const chips = () => host.last.screen.body.filter((node: Json) => node.type === 'chip')
      expect(chips().map((chip: Json) => chip.selected)).toEqual([true, false, false, false])
      host.send(chips()[2].onTap)
      expect(chips().map((chip: Json) => chip.selected)).toEqual([false, false, true, false])
    })
  })
})

describe('the layout screens in the guide', () => {
  const example = (title: string): string => {
    const fence = runBlocks.find(block => block.code.includes(`// expect: ${title}`))
    if (!fence) throw new Error(`no run block expects ${title}`)
    return fence.code
  }

  it('keeps the handler ids of the buttons in a keyed row across renders', async () => {
    await withProgram({ 'block.js': example('Run') }, 'block.js', ({ host }) => {
      const controls = (): Json => host.last.screen.body[2]
      expect(controls().body.map((button: Json) => button.onTap)).toEqual([
        'k:controls/pause#onTap',
        'k:controls/end#onTap',
      ])
      host.send('k:controls/pause#onTap')
      expect(controls().body[0]).toMatchObject({ label: 'Resume', icon: 'play', iconOnly: true })
    })
  })

  it('names each line of the summary by the key given to the component', async () => {
    await withProgram({ 'block.js': example('Summary') }, 'block.js', ({ host }) => {
      expect(host.last.screen.body.map((line: Json) => [line.type, line.key])).toEqual([
        ['row', 'distance'],
        ['row', 'time'],
        ['row', 'pace'],
      ])
    })
  })
})

/* ------------------------------------------------------------------ */
/* The tutorial                                                        */
/* ------------------------------------------------------------------ */

interface Step {
  number: number
  expect?: string
  /** The files this step shows in full, by project path. */
  files: Record<string, string>
}

const tutorial = markdown.find(doc => doc.file === path.join('docs', 'guide', 'tutorial.md'))

function tutorialSteps(): Step[] {
  if (!tutorial) throw new Error('docs/guide/tutorial.md is missing')
  const steps: Step[] = []
  let current: Step | undefined
  const stepStarts = tutorial.prose
    .map(entry => ({ entry, match: /^##\s+Step\s+(\d+)\b/.exec(entry.text) }))
    .filter(item => item.match)
    .map(item => ({ line: item.entry.line, number: Number(item.match![1]) }))
  for (const entry of tutorial.prose) {
    const heading = /^##\s+Step\s+(\d+)\b/.exec(entry.text)
    if (heading) {
      current = { number: Number(heading[1]), files: {} }
      steps.push(current)
    }
    const expectation = /<!--\s*expect:\s*(.*?)\s*-->/.exec(entry.text)
    if (expectation && current) current.expect = expectation[1]
  }
  for (const fence of tutorial.fences) {
    const owner = stepStarts.filter(start => start.line < fence.line).pop()
    const word = fence.info.find(w => w.startsWith('file='))
    if (!owner || !word) continue
    steps.find(step => step.number === owner.number)!.files[word.slice(5)] = fence.code + '\n'
  }
  return steps
}

const accumulate = (steps: Step[], upTo: number): Record<string, string> =>
  Object.assign({}, ...steps.slice(0, upTo + 1).map(step => step.files))

const jsOnly = (files: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).filter(([name]) => name.endsWith('.js')))

describe('tutorial', () => {
  const steps = tutorial ? tutorialSteps() : []

  it('numbers its steps from 1 without gaps', () => {
    expect(steps.length).toBeGreaterThan(1)
    expect(steps.map(step => step.number)).toEqual(steps.map((_, index) => index + 1))
  })

  it('shows what "wear init" writes in step 1', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-guide-init-'))
    try {
      initProject({ projectDir: dir, appName: 'Workouts', appId: 'com.example.workouts' })
      const shown = steps[0].files
      expect(shown['app/app.js']).toBe(fs.readFileSync(path.join(dir, 'app/app.js'), 'utf8'))
      expect(JSON.parse(shown['wear.config.json'])).toEqual(
        JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8')),
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test.each(steps.map((step, index) => [`step ${step.number}`, index] as const))(
    '%s runs and renders',
    async (_name, index) => {
      const files = jsOnly(accumulate(steps, index))
      await withProgram(files, 'app/app.js', ({ host, logs }) => {
        assertValidRenders(host)
        expect(logs.filter(entry => entry.level === 'error')).toEqual([])
        const expected = steps[index].expect
        expect(expected).toBeDefined()
        expect(host.last.screen.title).toBe(expected)
      })
    },
  )

  it('ends with exactly the files of examples/workouts', () => {
    const finalFiles = accumulate(steps, steps.length - 1)
    const onDisk = listFiles(EXAMPLE, file => !/README\.md$/.test(file)).map(file =>
      path.relative(EXAMPLE, file).split(path.sep).join('/'),
    )
    expect(Object.keys(finalFiles).sort()).toEqual(onDisk.sort())
    for (const [name, content] of Object.entries(finalFiles)) {
      expect({ name, content }).toEqual({
        name,
        content: fs.readFileSync(path.join(EXAMPLE, name), 'utf8'),
      })
    }
  })

  describe('the finished app', () => {
    const finalFiles = (): Record<string, string> =>
      jsOnly(
        Object.fromEntries(
          listFiles(path.join(EXAMPLE, 'app'), file => file.endsWith('.js')).map(file => [
            path.relative(EXAMPLE, file).split(path.sep).join('/'),
            fs.readFileSync(file, 'utf8'),
          ]),
        ),
      )

    it('follows a workout from the list to the detail screen and back', async () => {
      await withProgram(finalFiles(), 'app/app.js', ({ host, logs }) => {
        const home = host.last
        expect(home.screen.title).toBe('Workouts')
        expect(home.canGoBack).toBe(false)
        expect(home.depth).toBe(0)
        expect(home.theme).toEqual({ accent: '#ff6b35', positive: '#33cc88' })
        expect(host.find('metric').value).toBe('0')

        host.select('run')
        expect(host.last.screen.title).toBe('Outdoor Run')
        expect(host.last.canGoBack).toBe(true)
        expect(host.last.depth).toBe(1)
        expect(host.find('text').value).toBe('5 km')

        host.back()
        expect(host.last.screen.title).toBe('Workouts')
        expect(host.last.canGoBack).toBe(false)
        assertValidRenders(host)
        expect(logs.filter(entry => entry.level === 'error')).toEqual([])
      })
    })

    it('changes the list when the toggle flips app state', async () => {
      await withProgram(finalFiles(), 'app/app.js', ({ host }) => {
        expect(host.find('list').items[0]).toEqual({
          id: 'run',
          label: 'Outdoor Run',
          detail: '5 km',
        })
        host.flip('Show details')
        expect(host.find('toggle').value).toBe(false)
        expect(host.find('list').items[0]).toEqual({ id: 'run', label: 'Outdoor Run' })
      })
    })

    it('finishes a workout: store, haptic, storage and the screen behind it', async () => {
      await withProgram(finalFiles(), 'app/app.js', async program => {
        const { host } = program
        const { DevHaptics } = await program.hostImport('@wearjs/plugin-haptics')
        const { Storage } = await program.hostImport('@wearjs/plugin-storage')
        const play = vi.spyOn(DevHaptics.prototype, 'play')
        try {
          host.select('run')
          expect(host.find('metric').value).toBe('0')
          const rendersBefore = host.payloads.length

          host.tap('Finish')
          // The handler wrote the store, played a haptic and went back: one render.
          expect(host.payloads.length).toBe(rendersBefore + 1)
          expect(host.last.screen.title).toBe('Workouts')
          expect(host.find('metric').value).toBe('1')
          expect(host.find('progressRing').value).toBeCloseTo(1 / 3)

          // The plugin proxy resolves its implementation on a later tick.
          await program.flush()
          expect(play).toHaveBeenCalledWith({ type: 'success' })
          expect(await Storage.get({ key: 'workouts.done' })).toEqual({ value: '["run"]' })

          // A store change from outside any handler renders the screen that read
          // it, once the code that made it has returned.
          const { log } = program.load('app/store.js')
          log.actions.finish('swim')
          await program.flush()
          expect(host.find('metric').value).toBe('2')

          host.select('run')
          expect(host.find('metric', n => n.label === 'Done').value).toBe('1')
          expect(host.find('metric').unit).toBe('time')
          assertValidRenders(host)
        } finally {
          play.mockRestore()
        }
      })
    })

    it('restores what an earlier session saved when the home screen is entered', async () => {
      await withProgram(
        finalFiles(),
        'app/app.js',
        ({ host }) => {
          expect(host.find('metric').value).toBe('2')
        },
        async program => {
          const { Storage } = await program.hostImport('@wearjs/plugin-storage')
          await Storage.set({ key: 'workouts.done', value: '["swim","swim"]' })
        },
      )
    })
  })
})

/* ------------------------------------------------------------------ */
/* The example through the bundle pipeline                             */
/* ------------------------------------------------------------------ */

/**
 * Copy a package's sources so the bundler resolves it without a build. A
 * plugin package also keeps its version, its descriptor and its native
 * folder, which `wear sync` reads.
 */
function stagePackage(project: string, name: string, from: string): void {
  const target = path.join(project, 'node_modules', '@wearjs', name)
  fs.cpSync(path.join(ROOT, 'packages', from, 'src'), target, {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  const source = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'packages', from, 'package.json'), 'utf8'),
  ) as { version: string; wearjs?: { plugin: string } }
  if (source.wearjs !== undefined) {
    fs.cpSync(path.join(ROOT, 'packages', from, 'native'), path.join(target, 'native'), {
      recursive: true,
    })
    fs.copyFileSync(
      path.join(ROOT, 'packages', from, 'wear-plugin.json'),
      path.join(target, 'wear-plugin.json'),
    )
  }
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({
      name: `@wearjs/${name}`,
      version: source.wearjs === undefined ? '0.0.0' : source.version,
      main: 'index.ts',
      ...(source.wearjs === undefined ? {} : { wearjs: source.wearjs }),
    }),
  )
}

describe('the example through "wear sync"', () => {
  it('bundles and minifies, then runs against the bridge of the Wear OS shell', async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-guide-bundle-'))
    try {
      fs.cpSync(EXAMPLE, project, { recursive: true, filter: s => !/README\.md$/.test(s) })
      stagePackage(project, 'core', 'core')
      stagePackage(project, 'wearx', 'wearx')
      stagePackage(project, 'ui', 'ui')
      stagePackage(project, 'plugin-haptics', 'plugins/haptics')
      stagePackage(project, 'plugin-storage', 'plugins/storage')

      addPlatform(project, 'wearos')
      const [result] = syncProject(project, 'wearos')
      expect(result.platform).toBe('wearos')
      const bundle = fs.readFileSync(
        path.join(project, 'platforms/wearos/app/src/main/assets/app/app.js'),
        'utf8',
      )
      // Minified: no development names.
      expect(bundle).toMatch(/=>/)
      expect(bundle).not.toContain('celebrate')
      expect(bundle).not.toContain('__WEAR_DEV__')

      const host = new TestHost()
      const calls: { plugin: string; method: string; args: any }[] = []
      const errors: string[] = []
      const answers: Record<string, unknown> = {
        'Storage.get': { value: null },
      }
      const sandbox: any = {
        WEAR_PLATFORM: 'wearos',
        WearAndroidBridge: fakeHost((request: HostRequest) => {
          const args = request.args as any
          calls.push({ plugin: request.plugin, method: request.method, args })
          if (request.plugin === 'Ui' && request.method === 'render') host.render(args)
          const data = answers[`${request.plugin}.${request.method}`]
          Promise.resolve().then(() =>
            sandbox.__wearNativeResponse(
              request.callbackId,
              data === undefined ? undefined : JSON.stringify(data),
            ),
          )
        }),
        console: {
          log: () => undefined,
          info: () => undefined,
          warn: () => undefined,
          error: (...a: unknown[]) => errors.push(a.join(' ')),
        },
      }
      sandbox.globalThis = sandbox
      vm.createContext(sandbox)
      try {
        vm.runInContext(bundle, sandbox)
      } catch (error) {
        // The stack of a failure inside a minified bundle quotes the whole bundle.
        throw new Error(
          `the bundle failed to run: ${(error as Error).name}: ${(error as Error).message}`,
        )
      }
      await flush()

      assertValidRenders(host)
      expect(host.payloads[0].screen.title).toBe('Workouts')
      expect(host.payloads[0].theme.accent).toBe('#ff6b35')
      expect(calls.some(call => call.plugin === 'Storage' && call.method === 'get')).toBe(true)

      // Actions come back through the bridge event the shell raises.
      const action = (handlerId: string, value?: string): void =>
        sandbox.__wearNativeEvent(
          'Ui',
          'action',
          JSON.stringify({ handlerId, value, renderId: host.last.renderId }),
        )
      action(host.find('list').onSelect, 'swim')
      expect(host.last.screen.title).toBe('Pool Swim')
      action(host.find('button', n => n.label === 'Finish').onTap)
      await flush()
      expect(host.last.screen.title).toBe('Workouts')
      expect(host.find('metric').value).toBe('1')
      expect(calls.some(call => call.plugin === 'Haptics' && call.method === 'play')).toBe(true)
      expect(
        calls.some(
          call =>
            call.plugin === 'Storage' && call.method === 'set' && call.args.value === '["swim"]',
        ),
      ).toBe(true)
      assertValidRenders(host)
      expect(errors).toEqual([])
    } finally {
      fs.rmSync(project, { recursive: true, force: true })
    }
  })
})

/* ------------------------------------------------------------------ */
/* The complete example on each platform                               */
/* ------------------------------------------------------------------ */

const TEMPO = path.join(ROOT, 'examples', 'tempo')

/** What each plugin the example uses answers when every permission is granted. */
const GRANTED: Record<string, AnswerRule> = {
  'Storage.get': ok({ value: null }),
  'Storage.set': ok(),
  'SecureStorage.get': ok({ value: null }),
  'SecureStorage.set': ok(),
  'Speech.getAvailability': ok({ speech: true, sound: true }),
  'Speech.speak': ok({ completed: true }),
  'Speech.stop': ok(),
  'Speech.playTones': ok(),
  'SignIn.getAvailability': ok({ platform: true, password: false, web: true }),
  'Health.requestPermissions': ok({ granted: ['heartRate', 'steps'], daily: [] }),
  // Wear OS only: the watchOS plugin answers the permission check itself.
  'Health.checkPermissions': ok({ heartRate: 'granted', steps: 'granted' }),
  'Health.readHeartRate': ok({
    reading: { bpm: 64, timestamp: 1767225600000, source: 'measured' },
  }),
  'Health.startWorkout': ok(),
  'Health.startUpdates': ok(),
  'Health.stopUpdates': ok(),
  'Health.endWorkout': ok(),
  'Sessions.getState': ok({ active: false }),
  'Sessions.start': ok({ active: true, title: 'Breathe' }),
  'Sessions.end': ok(),
  'Haptics.play': ok(),
}

/** Every capability the example turns on, off: each shell answers its plugin with DISABLED. */
const ALL_OFF = {
  haptics: false,
  storage: false,
  health: false,
  speech: false,
  sessions: false,
  signIn: false,
  secureStorage: false,
}

type Node = Record<string, any>

/** The step object of a launched app, with the reads these tests share. */
async function launchTempo(
  project: string,
  platform: 'watchos' | 'wearos',
  options: { plugins?: Record<string, AnswerRule>; capabilities?: Record<string, boolean> },
) {
  const t = await launch({ project, platform, bundle: 'release', ...options })
  /** Chooses the row `id` of the list that has it. */
  const select = (id: string): Promise<void> =>
    t.select(
      t.get('list', (node: Node) => node.items.some((item: Node) => item.id === id)),
      id,
    )
  const tap = (type: string, label: string): Promise<void> => t.tap(t.get(type, label))
  /** Every payload passes the schema, and the app logged no error. */
  const valid = (): void => {
    expect(t.renders().length).toBeGreaterThan(0)
    t.renders().forEach(render => expect(validatePayload(render)).toEqual([]))
    expect(t.console().filter(line => line.startsWith('error: '))).toEqual([])
    expect(t.errors()).toEqual([])
  }
  const node = (type: string, label?: string): Node => t.get(type, label) as Node
  return { t, select, tap, valid, node }
}

describe('examples/tempo through "wear sync"', () => {
  let project: string
  const bundles: Record<string, string> = {}

  beforeAll(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-guide-tempo-'))
    fs.cpSync(TEMPO, project, {
      recursive: true,
      filter: source => !/(README\.md|\.spec\.ts|\.scenario\.ts)$/.test(source),
    })
    stagePackage(project, 'core', 'core')
    stagePackage(project, 'wearx', 'wearx')
    stagePackage(project, 'ui', 'ui')
    for (const name of [
      'haptics',
      'storage',
      'health',
      'speech',
      'sessions',
      'sign-in',
      'secure-storage',
    ]) {
      stagePackage(project, `plugin-${name}`, `plugins/${name}`)
    }
    addPlatform(project, 'watchos')
    addPlatform(project, 'wearos')
    const results = syncProject(project)
    expect(results.map(result => result.platform).sort()).toEqual(['watchos', 'wearos'])
    bundles.watchos = fs.readFileSync(path.join(project, 'platforms/watchos/app/app.js'), 'utf8')
    bundles.wearos = fs.readFileSync(
      path.join(project, 'platforms/wearos/app/src/main/assets/app/app.js'),
      'utf8',
    )
  })

  afterAll(() => {
    fs.rmSync(project, { recursive: true, force: true })
  })

  it('leaves the TypeScript app as esbuild writes it for QuickJS, on watchOS and on Wear OS', () => {
    for (const bundle of Object.values(bundles)) {
      expect(bundle).toMatch(/=>/)
      expect(bundle).not.toContain('__WEAR_DEV__')
    }
    expect(bundles.wearos).toBe(bundles.watchos)
  })

  test.each(['watchos', 'wearos'] as const)(
    'runs a coached run on %s: workout, laps, voice, summary, week goal',
    async platform => {
      const { t, select, tap, valid, node } = await launchTempo(project, platform, {
        plugins: GRANTED,
      })
      expect(t.screen().title).toBe('Tempo')
      expect(t.render().theme?.accent).toBe('#4ddc8c')
      expect(node('progressRing').label).toBe('0%')
      expect(t.text()).toContain('Week goal · 0.0\u00a0of\u00a05\u00a0km')
      // watchOS answers no permission check before a run asked for one.
      expect(node('metric', 'Heart rate').value).toBe(platform === 'wearos' ? '64' : '--')

      await select('easy')
      expect(t.screen().title).toBe('Easy run')
      expect(t.text()[0]).toBe('25 min · 5 steps')
      expect(node('button', 'Start').primaryAction).toBe(true)
      await tap('button', 'Start')
      expect(t.screen().title).toBe('Run')
      expect(node('metric', 'Pace').value).toBe('--:--')
      expect(node('progressRing').label).toBe('5:00')
      expect(t.text()).toContain('Step 1 of 5 · next: run')
      expect(t.calls('Health.startWorkout')[0].args).toEqual({ activity: 'running' })
      expect(t.calls('Health.startUpdates').map(call => call.args.metric)).toEqual([
        'heartRate',
        'steps',
      ])
      expect(t.calls('Speech.speak')[0].args).toEqual({
        text: 'Warm-up walk for 5 minutes.',
        rate: 1,
      })

      // 1500 steps at the 1 m stride, five minutes in: one lap of 1 km.
      await t.event('Health', 'sample', {
        metric: 'steps',
        value: 1500,
        timestamp: t.now() + 300000,
      })
      await t.event('Health', 'sample', { metric: 'heartRate', value: 150, timestamp: t.now() })
      expect(node('metric', 'Heart rate').value).toBe('150')
      expect(t.calls('Speech.speak').some(call => /^Lap 1, /.test(call.args.text))).toBe(true)
      await tap('button', 'Lap')
      expect(t.calls('Haptics.play').some(call => call.args.type === 'click')).toBe(true)

      await tap('button', 'End run')
      // The summary replaces the plan and the run: back leads home.
      expect(t.screen().title).toBe('Done')
      expect(t.depth()).toBe(1)
      expect(node('metric', 'Distance').value).toBe('1.50')
      expect(node('list').items[0].label).toBe('Lap 1')
      expect(t.text()).toContain('Kept on this watch.')
      // A run shorter than a minute is not saved to Health.
      expect(t.calls('Health.endWorkout')[0].args).toEqual({ save: false })
      expect(t.calls('Storage.set').some(call => call.args.key === 'tempo.history')).toBe(true)
      await t.back()
      expect(t.screen().title).toBe('Tempo')
      expect(node('progressRing').label).toBe('30%')
      expect(t.text()).toContain('Week goal · 1.5\u00a0of\u00a05\u00a0km')
      expect(node('metric', 'Heart rate').value).toBe('64')
      valid()
    },
  )

  test.each(['watchos', 'wearos'] as const)(
    'runs a breathing session on %s: pattern, session, haptics, spoken phase',
    async platform => {
      const { t, select, tap, valid, node } = await launchTempo(project, platform, {
        plugins: GRANTED,
      })
      await select('breathe')
      expect(t.screen().title).toBe('Breathe')
      expect(node('progressRing').label).toBe('In')
      expect(t.text()).toContain('6 breaths a minute')
      expect(node('stepper').value).toBe(3)
      await tap('chip', 'Focus')
      expect(node('chip', 'Focus').selected).toBe(true)
      expect(t.text()).toContain('5 breaths a minute')

      await tap('button', 'Begin')
      const [start] = t.calls('Sessions.start')
      expect(start.args.title).toBe('Breathe')
      expect(start.args.endsAt - t.now()).toBeGreaterThan(2.9 * 60 * 1000)
      expect(t.calls('Haptics.play').map(call => call.args.type)).toContain('start')
      expect(t.calls('Speech.speak').map(call => call.args.text)).toEqual(['In'])
      expect(node('button', 'End').primaryAction).toBe(true)

      await tap('button', 'End')
      expect(t.calls('Sessions.end')).toHaveLength(1)
      expect(t.find('button', 'Begin')).toBeDefined()
      expect(
        t
          .calls('Storage.set')
          .some(
            call =>
              call.args.key === 'tempo.settings' && /"breathPattern":"focus"/.test(call.args.value),
          ),
      ).toBe(true)
      valid()
    },
  )

  test.each(['watchos', 'wearos'] as const)(
    'changes the accent on %s, and sends a guest from Settings to the sign-in screen',
    async platform => {
      const { t, select, tap, valid, node } = await launchTempo(project, platform, {
        plugins: GRANTED,
      })
      await select('settings')
      expect(t.screen().title).toBe('Settings')
      expect(node('chip', 'Lime').selected).toBe(true)
      await tap('chip', 'Coral')
      expect(t.render().theme?.accent).toBe('#ff8c42')
      expect(t.render().theme?.critical).toBe('#ff6b5e')
      expect(node('chip', 'Coral').selected).toBe(true)
      expect(
        t
          .calls('Storage.set')
          .some(
            call => call.args.key === 'tempo.settings' && /"accent":"coral"/.test(call.args.value),
          ),
      ).toBe(true)

      expect(node('list').items[0]).toMatchObject({ label: 'Sign in', detail: 'Guest' })
      await select('account')
      expect(t.screen().title).toBe('Sign in')
      const label = platform === 'watchos' ? 'Sign in with Apple' : 'Sign in with Google'
      expect(t.find('button', label)).toBeDefined()

      await t.back()
      expect(t.text()).toContain('Tempo 1.0.0')
      await select('privacy')
      expect(t.screen().title).toBe('Privacy')
      expect(t.text().join(' ')).toContain('Without one, nothing is sent.')
      expect(
        t.text().includes('Runs of a minute or more are saved to Health with their heart rate.'),
      ).toBe(platform === 'watchos')
      valid()
    },
  )

  test.each(['watchos', 'wearos'] as const)(
    'reads the runs of an earlier version on %s and saves them without the heart rate',
    async platform => {
      const saved = {
        id: 'run-1767225600000',
        planId: 'easy',
        startedAt: 1767225600000,
        durationMs: 1500000,
        distance: 4200,
        laps: [],
        sync: 'local',
      }
      const { t, select, valid } = await launchTempo(project, platform, {
        plugins: {
          ...GRANTED,
          'Storage.get': (args: { key: string }) =>
            ok({
              value:
                args.key === 'tempo.history'
                  ? JSON.stringify([{ ...saved, averageHeartRate: 148 }, null])
                  : null,
            }),
        },
      })
      const writes = t.calls('Storage.set').filter(call => call.args.key === 'tempo.history')
      expect(writes.map(call => JSON.parse(call.args.value))).toEqual([[saved]])
      await select('history')
      expect(t.get('list').items).toHaveLength(1)
      valid()
    },
  )

  test.each(['watchos', 'wearos'] as const)(
    'keeps working on %s when every plugin it uses is turned off',
    async platform => {
      const { t, select, tap, valid, node } = await launchTempo(project, platform, {
        capabilities: ALL_OFF,
      })
      expect(t.screen().title).toBe('Tempo')
      // watchOS learns that health is off when a run asks for it.
      expect(t.text()).toContain(
        platform === 'wearos'
          ? 'Health is off in this build.'
          : 'Heart rate shows after your first run.',
      )

      await select('intervals')
      expect(t.text()[0]).toBe('6 × 400 m · 14 steps')
      await tap('button', 'Start')
      expect(t.screen().title).toBe('Run')
      expect(
        t
          .screen()
          .body.filter(item => item.color === 'warning')
          .map(item => item.value),
      ).toEqual([
        'Health is off in this build: no heart rate or distance.',
        'Press Lap at the end of each run step.',
      ])
      expect(t.text()).toContain('Step 1 of 14 · next: run')
      // Speech answered that it is off: the run does not try to speak.
      expect(t.calls('Speech.speak')).toEqual([])
      // Each call was answered as a shell answers a plugin whose capability is off.
      expect(t.calls().filter(call => call.plugin !== 'Ui').length).toBeGreaterThan(0)

      await tap('button', 'End run')
      expect(t.screen().title).toBe('Done')
      await t.back()
      expect(t.text()).toContain('Health is off in this build.')

      await select('breathe')
      await tap('button', 'Begin')
      expect(node('text', 'Sessions are off in this build: keep the screen on.')).toBeDefined()
      await tap('button', 'End')
      await t.back()

      await select('settings')
      expect(t.text()).toContain('This watch cannot speak; cues use sound and vibration.')
      expect(t.text()).toContain('Haptics are off in this build.')
      await select('account')
      expect(t.screen().title).toBe('Sign in')
      expect(t.find('text', (item: Node) => item.color === 'critical')?.value).toBe(
        'Sign-in is off in this build.',
      )
      valid()
    },
  )
})

describe('examples/tempo in a build without accounts', () => {
  let folder: string

  beforeAll(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-guide-tempo-guest-'))
  })

  afterAll(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })

  // Off with the packages installed, and off with them left out, as a store build has it.
  test.each([
    ['installed', ['sign-in', 'secure-storage']],
    ['left out', []],
  ])('has no way to a sign-in and sends nothing, with the packages %s', async (name, extra) => {
    const project = path.join(folder, name.replace(' ', '-'))
    fs.cpSync(TEMPO, project, {
      recursive: true,
      filter: source => !/(README\.md|\.spec\.ts|\.scenario\.ts)$/.test(source),
    })
    for (const file of ['wear.config.json', 'package.json']) {
      const json = JSON.parse(fs.readFileSync(path.join(project, file), 'utf8'))
      if (json.capabilities) {
        json.capabilities.signIn = false
        json.capabilities.secureStorage = false
        delete json.watchos.signInWithApple
      } else {
        for (const plugin of ['sign-in', 'secure-storage']) {
          if (!extra.includes(plugin)) delete json.dependencies[`@wearjs/plugin-${plugin}`]
        }
      }
      fs.writeFileSync(path.join(project, file), JSON.stringify(json, null, 2))
    }
    stagePackage(project, 'core', 'core')
    stagePackage(project, 'wearx', 'wearx')
    stagePackage(project, 'ui', 'ui')
    for (const plugin of ['haptics', 'storage', 'health', 'speech', 'sessions', ...extra]) {
      stagePackage(project, `plugin-${plugin}`, `plugins/${plugin}`)
    }

    for (const platform of ['watchos', 'wearos'] as const) {
      addPlatform(project, platform)
      const { t, select, tap, valid } = await launchTempo(project, platform, {
        plugins: {
          ...GRANTED,
          // The session an earlier build with accounts left behind.
          'SecureStorage.get': ok({
            value: JSON.stringify({ session: 's', name: '', provider: 'google', userId: '1' }),
          }),
        },
      })
      await select('easy')
      await tap('button', 'Start')
      await tap('button', 'End run')
      expect(t.text()).toContain('Kept on this watch.')
      await t.back()
      await t.phase('background')
      await t.phase('active')

      await select('settings')
      expect(t.all('sectionHeader').map(item => item.label ?? item.value)).not.toContain('Account')
      expect(t.all('list').flatMap(list => list.items.map((item: Node) => item.id))).toEqual([
        'privacy',
      ])
      await select('privacy')
      expect(t.text()).toContain('Tempo sends no data to a server.')
      expect(t.calls().map(call => call.plugin)).not.toContain('SignIn')
      expect(t.calls().map(call => call.plugin)).not.toContain('SecureStorage')
      expect(t.fetches()).toEqual([])
      valid()
    }
  })
})

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */

/** GitHub's heading anchors: lowercase, punctuation dropped, spaces to hyphens, -1 for repeats. */
function anchorsOf(doc: MarkdownFile): Set<string> {
  const seen = new Map<string, number>()
  const anchors = new Set<string>()
  for (const { text } of doc.prose) {
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(text)
    if (!heading) continue
    const base = heading[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*_~]/g, match => (match === '_' ? '_' : ''))
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s/g, '-')
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    anchors.add(count === 0 ? base : `${base}-${count}`)
  }
  return anchors
}

const withoutInlineCode = (text: string): string => text.replace(/`[^`]*`/g, '')

const parsedCache = new Map<string, MarkdownFile>()
const parsed = (abs: string): MarkdownFile => {
  if (!parsedCache.has(abs)) parsedCache.set(abs, parseMarkdown(abs))
  return parsedCache.get(abs)!
}

interface LinkRef {
  doc: string
  line: number
  target: string
}

const links: LinkRef[] = markdown.flatMap(doc =>
  doc.prose.flatMap(({ line, text }) =>
    Array.from(withoutInlineCode(text).matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)).map(
      match => ({ doc: doc.file, line, target: match[1] }),
    ),
  ),
)
const internalLinks = links.filter(link => !/^[a-z][a-z0-9+.-]*:/i.test(link.target))

describe('links', () => {
  it('finds links to check', () => {
    expect(internalLinks.length).toBeGreaterThan(0)
  })

  test.each(internalLinks.map(link => [`${link.doc}:${link.line} ${link.target}`, link] as const))(
    '%s',
    (_name, link) => {
      const [pathPart, fragment] = link.target.split('#')
      const from = path.join(ROOT, link.doc)
      const target = pathPart === '' ? from : path.resolve(path.dirname(from), pathPart)
      expect(fs.existsSync(target)).toBe(true)
      if (fragment !== undefined) {
        expect(target.endsWith('.md')).toBe(true)
        expect(Array.from(anchorsOf(parsed(target)))).toContain(fragment)
      }
    },
  )
})

/* ------------------------------------------------------------------ */
/* Commands and flags                                                  */
/* ------------------------------------------------------------------ */

const program = buildProgram(os.tmpdir())
/** The options of the program itself (`--no-banner`, `--no-color`), which every command takes. */
const globalFlags = program.options.map(option => option.long as string)
const commands = new Map(
  program.commands.map(command => [
    command.name(),
    new Set([...command.options.map(option => option.long as string), '--help', ...globalFlags]),
  ]),
)
const everyFlag = new Set(
  [...commands.values()].flatMap(flags => [...flags]).concat('--version', ...CREATE_WEAR_FLAGS),
)

/** Command lines the guide shows: inline code spans and `sh` fences. */
function commandSegments(): { where: string; text: string }[] {
  const segments: { where: string; text: string }[] = []
  for (const doc of markdown) {
    for (const { line, text } of doc.prose) {
      for (const span of text.matchAll(/`([^`]+)`/g)) {
        segments.push({ where: `${doc.file}:${line}`, text: span[1] })
      }
    }
    for (const fence of doc.fences.filter(f => ['sh', 'bash', 'shell'].includes(f.lang))) {
      fence.code.split('\n').forEach((text, index) => {
        segments.push({ where: `${doc.file}:${fence.line + 1 + index}`, text })
      })
    }
  }
  return segments
}

interface Invocation {
  where: string
  command?: string
  flags: string[]
}

function invocations(): { calls: Invocation[]; loneFlags: { where: string; flag: string }[] } {
  const calls: Invocation[] = []
  const loneFlags: { where: string; flag: string }[] = []
  for (const { where, text } of commandSegments()) {
    const trimmed = text.trim()
    if (/^--[a-z][a-z-]*/.test(trimmed) && !trimmed.includes('wear ')) {
      loneFlags.push({ where, flag: /^--[a-z][a-z-]*/.exec(trimmed)![0] })
      continue
    }
    for (const part of text.split(/&&|\|\||;|\|/)) {
      const tokens = part.replace(/#.*$/, '').trim().split(/\s+/)
      // `npm create wear` runs create-wear, whose flags are checked above.
      const at = tokens.findIndex((token, i) => token === 'wear' && tokens[i - 1] !== 'create')
      if (at === -1) continue
      const rest = tokens.slice(at + 1)
      const first = rest[0]
      const flags = rest
        .filter(token => /^--[a-z]/.test(token))
        .map(token => token.replace(/=.*$/, ''))
      calls.push({ where, command: first && !first.startsWith('-') ? first : undefined, flags })
    }
  }
  return { calls, loneFlags }
}

/** The flags of `npm create wear <dir> -- <flags>` lines, which the `wear` program does not own. */
function createWearFlags(): { where: string; flags: string[] }[] {
  return commandSegments()
    .filter(({ text }) => /\bcreate wear\b|\bcreate-wear\b/.test(text))
    .map(({ where, text }) => ({
      where,
      flags: text
        .replace(/#.*$/, '')
        .split(/\s+/)
        .filter(token => /^--[a-z]/.test(token)),
    }))
}

describe('npm create wear', () => {
  const created = createWearFlags()

  it('finds invocations to check', () => {
    expect(created.length).toBeGreaterThan(0)
    expect(created.some(entry => entry.flags.length > 0)).toBe(true)
  })

  test.each(created.map(entry => [entry.where, entry] as const))('%s', (_where, entry) => {
    entry.flags.forEach(flag => expect([...CREATE_WEAR_FLAGS, '--help']).toContain(flag))
  })

  it('documents every flag of the initializer, among them the ones that change its defaults', () => {
    const shown = new Set(
      commandSegments().flatMap(({ text }) => text.match(/--[a-z][a-z-]*/g) ?? []),
    )
    const missing = CREATE_WEAR_FLAGS.filter(flag => flag !== '--help' && !shown.has(flag))
    expect(missing).toEqual([])
    for (const flag of ['--no-install', '--platforms', '--yes']) {
      expect(created.some(entry => entry.flags.includes(flag))).toBe(true)
    }
  })

  it('puts the flags after "--", where npm hands them to the initializer', () => {
    const lines = commandSegments().filter(
      ({ text }) => /\bcreate wear\b/.test(text) && /--[a-z]/.test(text),
    )
    expect(lines.length).toBeGreaterThan(0)
    lines.forEach(({ text }) => expect(text).toMatch(/ -- .*--[a-z]/))
  })
})

describe('commands and flags', () => {
  const { calls, loneFlags } = invocations()

  it('finds invocations to check', () => {
    expect(calls.length).toBeGreaterThan(0)
    expect(loneFlags.length).toBeGreaterThan(0)
  })

  test.each(
    calls.map(
      call => [`${call.where} wear ${call.command ?? ''} ${call.flags.join(' ')}`, call] as const,
    ),
  )('%s', (_name, call) => {
    if (call.command === undefined) {
      call.flags.forEach(flag => expect(['--help', ...globalFlags]).toContain(flag))
      return
    }
    expect(Array.from(commands.keys())).toContain(call.command)
    const known = commands.get(call.command)!
    call.flags.forEach(flag => expect(Array.from(known)).toContain(flag))
  })

  test.each(loneFlags.map(entry => [`${entry.where} ${entry.flag}`, entry] as const))(
    '%s',
    (_name, entry) => {
      expect(Array.from(everyFlag)).toContain(entry.flag)
    },
  )
})

/* ------------------------------------------------------------------ */
/* wear.config.json                                                    */
/* ------------------------------------------------------------------ */

const BASE_CONFIG = { appId: 'com.example.app', appName: 'App', appDir: 'app' }

const deepMerge = (base: any, extra: any): any =>
  Object.fromEntries(
    Object.entries({ ...base, ...extra }).map(([key, value]) => [
      key,
      value && typeof value === 'object' && !Array.isArray(value)
        ? deepMerge(base[key] ?? {}, extra[key] ?? {})
        : (extra[key] ?? base[key]),
    ]),
  )

const configBlocks = allFences.filter(
  fence =>
    fence.lang === 'json' &&
    (fence.info.includes('wear.config.json') || fence.info.includes('file=wear.config.json')),
)

const configSpans: { where: string; key: string }[] = []
for (const doc of markdown) {
  for (const { line, text } of doc.prose) {
    for (const span of text.matchAll(/`((?:watchos|wearos|capabilities|network)\.[A-Za-z]+)`/g)) {
      configSpans.push({ where: `${doc.file}:${line}`, key: span[1] })
    }
    // Tables whose first column is headed "Key" list configuration keys.
    const row = /^\|\s*`([A-Za-z.]+)`\s*\|/.exec(text)
    if (row && doc.file.endsWith('configuration.md')) {
      configSpans.push({ where: `${doc.file}:${line}`, key: row[1] })
    }
  }
}

describe('wear.config.json', () => {
  it('finds blocks and keys to check', () => {
    expect(configBlocks.length).toBeGreaterThan(0)
    expect(configSpans.length).toBeGreaterThan(0)
  })

  test.each(configBlocks.map(fence => [fenceId(fence), fence] as const))('%s', (_id, fence) => {
    const parsedBlock = JSON.parse(fence.code)
    const fragment = fence.info.includes('fragment')
    const config = fragment ? deepMerge(BASE_CONFIG, parsedBlock) : parsedBlock
    expect(() => validateConfig(config)).not.toThrow()
    expect(unknownConfigKeys(config)).toEqual([])
  })

  test.each(configSpans.map(entry => [`${entry.where} ${entry.key}`, entry] as const))(
    '%s',
    (_name, entry) => {
      expect(specAt(entry.key)).toBeDefined()
    },
  )
})

/* ------------------------------------------------------------------ */
/* The example's dependencies and untagged JSON                        */
/* ------------------------------------------------------------------ */

describe('guide hygiene', () => {
  it("names the workspace packages at their current versions in the examples' package.json", () => {
    const versions = new Map<string, string>()
    const scan = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === 'node_modules') continue
        const manifest = path.join(dir, entry.name, 'package.json')
        if (fs.existsSync(manifest)) {
          const { name, version } = JSON.parse(fs.readFileSync(manifest, 'utf8'))
          versions.set(name, version)
        }
        if (entry.name === 'plugins') scan(path.join(dir, entry.name))
      }
    }
    scan(path.join(ROOT, 'packages'))
    for (const example of [EXAMPLE, TEMPO]) {
      const manifest = JSON.parse(fs.readFileSync(path.join(example, 'package.json'), 'utf8'))
      const wanted = { ...manifest.dependencies, ...manifest.devDependencies }
      const names = Object.keys(wanted).filter(name => name.startsWith('@wearjs/'))
      expect(names.length).toBeGreaterThan(0)
      for (const name of names) {
        expect({ example: path.basename(example), name, range: wanted[name] }).toEqual({
          example: path.basename(example),
          name,
          range: `^${versions.get(name)}`,
        })
      }
    }
  })

  it('tags every JSON block, so none is skipped by the checks', () => {
    const untagged = allFences
      .filter(fence => fence.file.startsWith('docs') && fence.lang === 'json')
      .filter(
        fence =>
          !fence.info.includes('wear.config.json') &&
          !fence.info.includes('payload') &&
          !fence.info.includes('session') &&
          !fence.info.some(word => word.startsWith('file=')),
      )
      .map(fenceId)
    expect(untagged).toEqual([])
  })
})

/* ------------------------------------------------------------------ */
/* Payload blocks and quoted messages                                  */
/* ------------------------------------------------------------------ */

const payloadBlocks = allFences.filter(
  fence => fence.lang === 'json' && fence.info.includes('payload'),
)

describe('payload blocks', () => {
  it('finds payloads to check', () => {
    expect(payloadBlocks.length).toBeGreaterThan(0)
  })

  test.each(payloadBlocks.map(fence => [fenceId(fence), fence] as const))('%s', (_id, fence) => {
    expect(validatePayload(JSON.parse(fence.code))).toEqual([])
  })
})

const sessionBlocks = allFences.filter(
  fence => fence.lang === 'json' && fence.info.includes('session'),
)

describe('session file blocks', () => {
  it('finds session files to check', () => {
    expect(sessionBlocks.length).toBeGreaterThan(0)
  })

  test.each(sessionBlocks.map(fence => [fenceId(fence), fence] as const))('%s', (_id, fence) => {
    const written = JSON.parse(fence.code) as { events: unknown[]; frames: unknown[] }
    const result = readSessionFile(written)
    expect(result.ok ? 'ok' : result.message).toBe('ok')
    // Nothing of the example is left out as malformed.
    expect(result.ok && [result.file.events.length, result.file.frames.length]).toEqual([
      written.events.length,
      written.frames.length,
    ])
  })
})

/** Source text of the packages, with templates and string joins flattened so messages can be found in it. */
function messageCorpus(): string {
  const roots = [
    ...['core', 'ui', 'wearx', 'cli', 'preview', 'devtools', 'testing'].map(name =>
      path.join(ROOT, 'packages', name, 'src'),
    ),
    ...fs
      .readdirSync(path.join(ROOT, 'packages', 'plugins'))
      .map(name => path.join(ROOT, 'packages', 'plugins', name, 'src')),
  ]
  const files = [
    ...roots.flatMap(root =>
      fs.existsSync(root)
        ? listFiles(root, file => /\.(ts|vue)$/.test(file) && !/\.(spec|type-test)\.ts$/.test(file))
        : [],
    ),
    // The shells' sources and the plugins' native sources, as real files, and
    // the scripted shell of a test run.
    ...[
      path.join(ROOT, 'packages', 'cli', 'native'),
      path.join(ROOT, 'packages', 'cli', 'testing'),
      ...fs
        .readdirSync(path.join(ROOT, 'packages', 'plugins'))
        .map(name => path.join(ROOT, 'packages', 'plugins', name, 'native')),
    ].flatMap(root =>
      fs.existsSync(root) ? listFiles(root, file => /\.(swift|kt|c|h|js|xml)$/.test(file)) : [],
    ),
  ]
  return files
    .map(file => fs.readFileSync(file, 'utf8'))
    .join('\n')
    .replace(/__WEAR_TOKEN_[A-Z0-9_]+__/g, '<>')
    .replace(/\\\\"/g, '"')
    .replace(/\\"/g, '"')
    .replace(/\$\{CONFIG_FILE\}/g, 'wear.config.json')
    .replace(/\$\{KEYSTORE_PROPERTIES\}/g, 'keystore.properties')
    .replace(/(['"`])\s*\+\s*\n?\s*(['"`])/g, '')
    .replace(/\\+\([^)]*\)/g, '<>')
    .replace(/\$\{[^}]*\}/g, '<>')
    .replace(/\$[A-Za-z_][A-Za-z0-9_]*/g, '<>')
    .replace(/<[^<>\n]*>/g, '<>')
}

const messageBlocks = allFences.filter(
  fence =>
    fence.lang === 'text' && fence.info.includes('message') && !fence.info.includes('external'),
)

describe('quoted messages', () => {
  const corpus = messageCorpus()

  it('finds messages to check', () => {
    expect(messageBlocks.length).toBeGreaterThan(0)
  })

  test.each(messageBlocks.map(fence => [fenceId(fence), fence] as const))('%s', (_id, fence) => {
    // Runtime errors are printed as "[wear] <context>: <error>"; the context is
    // a separate string in the source, so the prefix is checked on its own.
    const message = fence.code.trim()
    if (message.startsWith('[wear] ')) {
      expect(corpus).toContain('[wear] <>: <>')
    }
    const segments = message
      .replace(/^\[wear\] /, '')
      .replace(/<[^<>\n]*>/g, '<>')
      .split('<>')
      .map(part => part.trim())
      .filter(part => part.length >= 5)
    expect(segments.length).toBeGreaterThan(0)
    expect(segments.filter(segment => !corpus.includes(segment))).toEqual([])
  })
})

/* ------------------------------------------------------------------ */
/* Failures the plugin packages' documents state                       */
/* ------------------------------------------------------------------ */

/** The plugin packages, by folder. */
const pluginFolders = (): string[] => fs.readdirSync(path.join(ROOT, 'packages', 'plugins'))

/** The documents of a plugin package: its README, and REFERENCE.md when it has one. */
const pluginDocuments = (name: string): string[] =>
  ['README.md', 'REFERENCE.md']
    .map(file => `packages/plugins/${name}/${file}`)
    .filter(file => fs.existsSync(path.join(ROOT, file)))

/** The failure table of each plugin package (`src/failures.ts`), by folder. */
const failureTables = async (): Promise<Record<string, FailureTable<string>>> => {
  const tables: Record<string, FailureTable<string>> = {}
  for (const name of pluginFolders()) {
    const exports = await import(path.join(ROOT, 'packages', 'plugins', name, 'src', 'failures'))
    const table = Object.values(exports).find(
      (value): value is FailureTable<string> =>
        typeof value === 'object' && value !== null && 'specs' in value,
    )
    if (!table) throw new Error(`packages/plugins/${name}/src/failures.ts has no failure table`)
    tables[name] = table
  }
  return tables
}

interface StatedFailure {
  file: string
  message: string
  code: string
}

/**
 * The failures a plugin document states with their code, in the forms the
 * documents use: "`<message>` (`<CODE>`)", "(`code` `<CODE>`): `<message>`" and
 * "`<CODE>` for `<message>`, `<message>` and `<message>`".
 */
function statedFailures(file: string): StatedFailure[] {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\s+/g, ' ')
  const known = new Set<string>(BRIDGE_ERROR_CODES)
  const found: StatedFailure[] = []
  for (const match of text.matchAll(/`([^`]+)` \(`([A-Z_]+)`\)/g)) {
    if (known.has(match[2])) found.push({ file, message: match[1], code: match[2] })
  }
  for (const match of text.matchAll(/\(`code` `([A-Z_]+)`\): `([^`]+)`/g)) {
    if (known.has(match[1])) found.push({ file, message: match[2], code: match[1] })
  }
  for (const match of text.matchAll(/`([A-Z_]+)` for ((?:`[^`]+`(?:,| and| or)? ?)+)/g)) {
    if (!known.has(match[1])) continue
    for (const item of match[2].matchAll(/`([^`]+)`/g)) {
      found.push({ file, message: item[1], code: match[1] })
    }
  }
  return found
}

/** The parts of a message around its placeholders (`<name>`, `{name}`, `…`). */
const messageParts = (message: string): string[] =>
  message
    .replace(/<[^<>]*>|\{[A-Za-z_][A-Za-z0-9_]*\}|…/g, '\u0000')
    .split('\u0000')
    .map(part => part.trim())
    .filter(part => part.length >= 3)

describe('failures in the plugin documents', () => {
  let tables: Record<string, FailureTable<string>> = {}
  beforeAll(async () => {
    tables = await failureTables()
  })
  const stated = pluginFolders().flatMap(name =>
    pluginDocuments(name)
      .flatMap(statedFailures)
      .map(entry => ({ ...entry, name })),
  )

  it('finds failures to check', () => {
    expect(stated.length).toBeGreaterThanOrEqual(10)
  })

  test.each(stated.map(entry => [`${entry.file}: ${entry.message}`, entry] as const))(
    '%s',
    (_id, entry) => {
      // Every table entry whose message holds the stated text has the stated code.
      const parts = messageParts(entry.message)
      expect(parts.length).toBeGreaterThan(0)
      const matches = Object.entries(tables[entry.name].specs as Record<string, FailureSpec>)
        .filter(([, spec]) => parts.every(part => spec.message.includes(part)))
        .map(([id, spec]) => ({ id, code: spec.code }))
      expect(matches.length).toBeGreaterThan(0)
      expect(matches.filter(match => match.code !== entry.code)).toEqual([])
    },
  )

  it('states the code of the "disabled" message as the runtime raises it', () => {
    const disabled = Object.keys(tables).filter(name =>
      pluginDocuments(name).some(file =>
        fs
          .readFileSync(path.join(ROOT, file), 'utf8')
          .replace(/\s+/g, ' ')
          .includes('the "disabled" message (`code` `DISABLED`)'),
      ),
    )
    expect(disabled.length).toBeGreaterThan(0)
    expect(BRIDGE_FAILURES.specs.disabled.code).toBe('DISABLED')
    expect(BRIDGE_FAILURES.specs.disabled.message).toContain('is disabled: set {setting}')
  })
})

/* ------------------------------------------------------------------ */
/* Calls and events on the plugin pages                                */
/* ------------------------------------------------------------------ */

interface PluginSurface {
  /** Each method as the pages write it: `start({ title, endsAt? })`. */
  calls: string[]
  events: string[]
}

/** The methods and the events that a plugin package's types declare. */
function pluginSurface(name: string): PluginSurface {
  const folder = path.join(ROOT, 'packages', 'plugins', name, 'src')
  const interfaces = new Map<string, ts.InterfaceDeclaration>()
  for (const file of fs.readdirSync(folder)) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue
    const text = fs.readFileSync(path.join(folder, file), 'utf8')
    ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true).forEachChild(node => {
      if (ts.isInterfaceDeclaration(node)) interfaces.set(node.name.text, node)
    })
  }
  const className = name.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase())
  const plugin = interfaces.get(`${className}Plugin`)
  if (!plugin) throw new Error(`packages/plugins/${name} declares no ${className}Plugin`)

  const names = (members: ts.NodeArray<ts.TypeElement>): string[] =>
    members.map(member => `${member.name?.getText()}${member.questionToken ? '?' : ''}`)
  const optionNames = (type: ts.TypeNode | undefined): string[] => {
    if (type && ts.isTypeLiteralNode(type)) return names(type.members)
    const declared = type && interfaces.get(type.getText())
    if (!declared) throw new Error(`${name}: no interface for the options ${type?.getText()}`)
    return names(declared.members)
  }
  const calls = plugin.members.filter(ts.isMethodSignature).flatMap(method => {
    const call = method.name.getText()
    if (call === 'addListener') return []
    const [options] = method.parameters
    return options ? `${call}({ ${optionNames(options.type).join(', ')} })` : `${call}()`
  })
  return {
    calls,
    events: names(interfaces.get(`${className}Events`)?.members ?? ts.factory.createNodeArray()),
  }
}

/**
 * The widgets plugin: an app calls the widgets that `defineWidgets` makes,
 * which call the plugin.
 */
function widgetSurface(): PluginSurface {
  const text = fs.readFileSync(path.join(ROOT, 'packages/plugins/widgets/src/index.ts'), 'utf8')
  const source = ts.createSourceFile('index.ts', text, ts.ScriptTarget.Latest, true)
  const widget = source.statements.find(
    node => ts.isInterfaceDeclaration(node) && node.name.text === 'Widget',
  ) as ts.InterfaceDeclaration
  const calls = widget.members
    .filter(ts.isMethodSignature)
    .map(({ name, parameters }) => `${name.getText()}(${parameters.map(p => p.name.getText())})`)
  return { calls, events: [] }
}

/** The code in the first column of the table under a heading of a page. */
function firstColumn(page: string, heading: string): string[] {
  const section = page.split(/^## /m).find(part => part.startsWith(`${heading}\n`)) ?? ''
  return [...section.matchAll(/^\| (`.*?) +\| /gm)].flatMap(row =>
    [...row[1].matchAll(/`([^`]+)`/g)].map(code => code[1]),
  )
}

describe('the calls and events on the plugin pages', () => {
  it.each(pluginFolders())('are the ones the types of %s declare', name => {
    const page = fs.readFileSync(path.join(DOCS, 'plugins', `${name}.md`), 'utf8')
    const { calls, events } = name === 'widgets' ? widgetSurface() : pluginSurface(name)
    expect(calls.length).toBeGreaterThan(0)
    expect(firstColumn(page, 'Calls').sort()).toEqual(calls.sort())
    expect(firstColumn(page, 'Events').sort()).toEqual(events.sort())
  })
})

/* ------------------------------------------------------------------ */
/* Behaviors the guide describes                                       */
/* ------------------------------------------------------------------ */

const HEAD = `import { defineApp, defineTheme, WScreen, WText, WButton, WList } from '@wearjs/ui'
import { createStore } from '@wearjs/wearx'
`

describe('documented behaviors', () => {
  it('sends one render for the synchronous writes of a handler, and one per turn otherwise', async () => {
    const source =
      HEAD +
      `
const store = createStore({ state: { n: 0 } })
const app = defineApp({
  state: { a: 0, b: 0 },
  screens: {
    home: {
      render: ({ state, set }) => WScreen({ title: 'T' + state.a + state.b + store.select(s => s.n), body: [
        WButton({ label: 'sync', onTap: () => { set({ a: state.a + 1 }); set({ b: state.b + 1 }); store.setState({ n: 1 }) } }),
        WButton({ label: 'async', onTap: async () => { await null; set({ a: 7 }); set({ b: 8 }); await null; set({ a: 9 }) } }),
      ] }),
      onEnter: ({ set }) => { set({ a: 2 }); set({ b: 3 }) },
    },
  },
})
app.start()
globalThis.__stream = () => { app.setState({ a: 4 }); app.setState({ b: 5 }); store.setState({ n: 6 }) }
`
    await withProgram({ 'a.js': source }, 'a.js', async ({ host, flush: wait }) => {
      // start(): the first render, then one render for home's onEnter writes.
      expect(host.payloads.map((p: Json) => p.screen.title)).toEqual(['T000', 'T230'])
      const before = host.payloads.length
      host.tap('sync')
      expect(host.payloads.length).toBe(before + 1)
      expect(host.last.screen.title).toBe('T341')
      // One render per turn of the async handler.
      host.tap('async')
      await wait()
      expect(host.payloads.slice(before + 1).map((p: Json) => p.screen.title)).toEqual([
        'T781',
        'T981',
      ])
      // Writes from outside a handler: one render, after them.
      ;(globalThis as any).__stream()
      expect(host.payloads.length).toBe(before + 3)
      await wait()
      expect(host.payloads.length).toBe(before + 4)
      expect(host.last.screen.title).toBe('T456')
      delete (globalThis as any).__stream
    })
  })

  it('drops an action from a render older than four renders, and from a covered screen', async () => {
    const source =
      HEAD +
      `
let taps = 0
globalThis.__taps = () => taps
const app = defineApp({
  state: { n: 0 },
  screens: {
    home: ({ state, set, navigate }) => WScreen({ title: 'Home ' + state.n, body: [
      WButton({ label: 'tap', onTap: () => { taps++ } }),
      WButton({ label: 'bump', onTap: () => set({ n: state.n + 1 }) }),
      WButton({ label: 'go', onTap: () => navigate('next') }),
    ] }),
    next: () => WScreen({ title: 'Next', body: [] }),
  },
})
app.start()
`
    await withProgram({ 'a.js': source }, 'a.js', ({ host }) => {
      const taps = (): number => (globalThis as any).__taps()
      const tap = host.find('button', n => n.label === 'tap').onTap
      const firstRender = host.last.renderId
      // Three more renders keep the first one inside the history of four.
      for (let i = 0; i < 3; i++) host.tap('bump')
      host.sendStamped(tap, firstRender)
      expect(taps()).toBe(1)
      // A fourth pushes it out: the action is dropped.
      host.tap('bump')
      host.sendStamped(tap, firstRender)
      expect(taps()).toBe(1)
      // The current render still runs.
      host.send(tap)
      expect(taps()).toBe(2)
      // An action from a screen that is covered is dropped.
      const homeRender = host.last.renderId
      host.tap('go')
      host.sendStamped(tap, homeRender)
      expect(taps()).toBe(2)
    })
  })

  it('runs guards, lifecycle hooks, and reports a redirect loop', async () => {
    const source =
      HEAD +
      `
const order = []
globalThis.__order = order
const app = defineApp({
  state: {},
  screens: {
    home: {
      render: ({ navigate }) => WScreen({ title: 'Home', body: [
        WButton({ label: 'a', onTap: () => navigate('a') }),
        WButton({ label: 'blocked', onTap: () => navigate('blocked') }),
        WButton({ label: 'bounce', onTap: () => navigate('ping') }),
      ] }),
      onEnter: () => order.push('enter home'),
    },
    a: {
      render: ({ navigate, back }) => WScreen({ title: 'A', body: [WButton({ label: 'deeper', onTap: () => navigate('b') }), WButton({ label: 'back', onTap: () => back() })] }),
      onEnter: () => order.push('enter a'),
      onLeave: () => order.push('leave a'),
    },
    b: { render: () => WScreen({ title: 'B', body: [] }), onEnter: () => order.push('enter b'), onLeave: () => order.push('leave b') },
    blocked: { canEnter: () => false, render: () => WScreen({ title: 'Blocked', body: [] }) },
    ping: { canEnter: () => ({ redirect: 'pong' }), render: () => WScreen({ title: 'Ping', body: [] }) },
    pong: { canEnter: () => ({ redirect: 'ping' }), render: () => WScreen({ title: 'Pong', body: [] }) },
  },
})
app.start()
`
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await withProgram({ 'a.js': source }, 'a.js', ({ host }) => {
        const order = (globalThis as any).__order as string[]
        host.tap('a')
        host.tap('deeper')
        host.back()
        expect(host.last.screen.title).toBe('A')
        host.tap('back')
        expect(order).toEqual(['enter home', 'enter a', 'enter b', 'leave b', 'leave a'])
        host.tap('blocked')
        expect(host.last.screen.title).toBe('Home')
        host.tap('bounce')
        const printed = errors.mock.calls.map(call => String(call[0])).join('\n')
        expect(printed).toContain(
          '[wear] handler on screen "home": Error: Guard redirect loop: more than 10 redirects (ping -> pong',
        )
      })
    } finally {
      errors.mockRestore()
    }
  })

  it('keeps the previous screen and reports when a render throws', async () => {
    const source =
      HEAD +
      `
defineApp({
  state: { broken: false },
  screens: {
    home: ({ state, set }) => {
      if (state.broken) throw new TypeError('boom')
      return WScreen({ title: 'Fine', body: [WButton({ label: 'break', onTap: () => set({ broken: true }) })] })
    },
  },
}).start()
`
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await withProgram({ 'a.js': source }, 'a.js', ({ host }) => {
        host.tap('break')
        expect(host.last.screen.title).toBe('Fine')
        expect(String(errors.mock.calls[0][0])).toContain(
          '[wear] render of screen "home": TypeError: boom',
        )
      })
    } finally {
      errors.mockRestore()
    }
  })

  it('renders a screen only when a value it read changed, and whenever skips the initial value', async () => {
    const source =
      HEAD +
      `
const read = createStore({ state: { n: 0 } })
const unread = createStore({ state: { n: 0 } })
let renders = 0
globalThis.__stores = { read, unread, renders: () => renders }
const seen = []
globalThis.__seen = seen
read.whenever(s => s.n, (next, prev) => seen.push([prev, next]))
defineApp({ state: {}, screens: { home: () => { renders++; return WScreen({ title: 'S' + read.select(s => s.n), body: [] }) } } }).start()
`
    await withProgram({ 'a.js': source }, 'a.js', async ({ host, flush: wait }) => {
      const { read, unread, renders } = (globalThis as any).__stores
      const count = renders()
      const sent = host.payloads.length
      unread.setState({ n: 1 })
      await wait()
      expect(renders()).toBe(count)
      // A write that leaves the value the screen read as it was runs no render.
      read.setState({ n: 0 })
      await wait()
      expect(renders()).toBe(count)
      expect(host.payloads.length).toBe(sent)
      expect((globalThis as any).__seen).toEqual([])
      read.setState({ n: 2 })
      await wait()
      expect(renders()).toBe(count + 1)
      expect(host.last.screen.title).toBe('S2')
      expect((globalThis as any).__seen).toEqual([[0, 2]])
    })
  })

  it('validates and normalizes theme colors, and rejects a bad one with the quoted message', async () => {
    await withProgram(
      {
        'a.js':
          HEAD +
          'defineApp({ state: {}, screens: { home: () => WScreen({ body: [] }) } }).start()\n',
      },
      'a.js',
      async ({ host, hostImport, flush: wait }) => {
        const { defineTheme } = await hostImport('@wearjs/ui')
        defineTheme({ muted: '#ABC' })
        await wait()
        expect(host.last.theme).toEqual({ muted: '#aabbcc' })
        expect(() => defineTheme({ accent: 'red' })).toThrow(
          'defineTheme: "accent" must be a hex color like #RRGGBB, RRGGBB or #RGB, got "red"',
        )
      },
    )
  })

  it('rejects a plugin call with no implementation, and a missing method', async () => {
    await withProgram({ 'a.js': HEAD }, 'a.js', async ({ hostImport }) => {
      const { registerPlugin } = await hostImport('@wearjs/core')
      const none = registerPlugin('Nothing', {})
      await expect(none.run()).rejects.toThrow('"Nothing" has no implementation for platform "dev"')
      const partial = registerPlugin('Partial', { dev: {} })
      await expect(partial.run()).rejects.toThrow(
        '"Partial.run" has no implementation for platform "dev"',
      )
    })
  })
})

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

describe('the node reference in the guide', () => {
  const screens = fs.readFileSync(path.join(DOCS, 'guide', 'screens.md'), 'utf8')

  it('has a section for every node type', () => {
    for (const [type, spec] of Object.entries(NODE_SPECS)) {
      expect(screens).toContain(`### ${type}\n`)
      expect(screens).toContain(spec.component)
    }
  })

  it('states the image limits that wear sync enforces', () => {
    const section = screens.slice(
      screens.indexOf('### image\n'),
      screens.indexOf('## The render payload'),
    )
    expect(section).toContain(`1 MB (${MAX_IMAGE_BYTES.toLocaleString('en-US')} bytes) per file`)
    expect(section).toContain(`${MAX_TOTAL_BYTES / (1024 * 1024)} MB for all files together`)
    expect(section).toContain(`${MAX_PNG_SIDE} pixels on the longer side of a PNG`)
  })

  it('lists exactly the names of the icon table', () => {
    const section = screens.slice(screens.indexOf('### icon\n'))
    const paragraph = section.split('\n').find(line => line.startsWith('The names are '))
    expect(paragraph).toBeDefined()
    const listed = [...(paragraph as string).matchAll(/`([a-z-]+)`/g)].map(match => match[1])
    expect(listed).toEqual([...ICON_NAMES])
  })
})

it('reports what it checked when DOCS_STATS is set', () => {
  if (!process.env.DOCS_STATS) return
  const { calls, loneFlags } = invocations()
  const steps = tutorial ? tutorialSteps().length : 0
  process.stdout.write(
    `\nDOCS_STATS ${JSON.stringify({
      runBlocks: runBlocks.length,
      tutorialSteps: steps,
      links: internalLinks.length,
      anchors: internalLinks.filter(link => link.target.includes('#')).length,
      commandLines: calls.length,
      commandNames: Array.from(new Set(calls.map(call => call.command).filter(Boolean))).sort(),
      flags: calls.reduce((sum, call) => sum + call.flags.length, 0) + loneFlags.length,
      configBlocks: configBlocks.length,
      configKeys: configSpans.length,
    })}\n`,
  )
})
