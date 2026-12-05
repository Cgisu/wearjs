import * as fs from 'fs'
import * as path from 'path'
import * as vm from 'vm'
import { stageProject } from '../../../test-support/stage-project'
import { buildDeviceBundleDetailed } from './commands/sync'
import { WEAR_LOWERING_HELPERS } from './lowering'

/**
 * Each plugin package exports its failure table as `<package>/failures`: the
 * table, and nothing that registers the plugin, so that a scenario file of
 * the testing kit can import it beside the app without a second plugin.
 */

const PLUGINS = path.resolve(__dirname, '..', '..', 'plugins')
const names = fs
  .readdirSync(PLUGINS)
  .filter(name => fs.existsSync(path.join(PLUGINS, name, 'package.json')))

/** The names a script defines at its top level, evaluated alone. */
const definedBy = (code: string): string[] => {
  const context = vm.createContext({})
  const before = vm.runInContext('Object.getOwnPropertyNames(globalThis)', context) as string[]
  vm.runInContext(code, context)
  const after = vm.runInContext('Object.getOwnPropertyNames(globalThis)', context) as string[]
  return after.filter(name => !before.includes(name))
}

/**
 * The helpers every device bundle declares at its top level: those of the
 * class transform and those the TypeScript compiler emits when it lowers.
 */
const LOWERING_HELPERS = definedBy(WEAR_LOWERING_HELPERS)
const COMPILER_HELPERS =
  /^__(assign|awaiter|extends|generator|makeTemplateObject|read|rest|spread|spreadArray|spreadArrays|values)$/

describe('the failures export of the plugin packages', () => {
  it.each(names)('%s exports src/failures.ts as ./failures', name => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PLUGINS, name, 'package.json'), 'utf8'))
    expect(fs.existsSync(path.join(PLUGINS, name, 'src', 'failures.ts'))).toBe(true)
    expect(manifest.exports['./failures']).toEqual({
      types: './dist/failures.d.ts',
      module: './dist/esm/failures.js',
      default: './dist/failures.js',
    })
  })

  it('bundles every table for a watch engine, defining no global beyond the lowering helpers', () => {
    const project = stageProject({
      files: {
        'wear.config.json': JSON.stringify({
          appId: 'com.example.tables',
          appName: 'Tables',
          appDir: 'app',
        }),
        'app/tables.js': [
          ...names.map(
            (name, index) => `import * as table${index} from '@wearjs/plugin-${name}/failures'`,
          ),
          `const tables = [${names.map((_, index) => `table${index}`).join(', ')}]`,
          '  .map(module => Object.keys(module).map(key => module[key])[0])',
          `if (tables.filter(table => table && table.specs).length !== ${names.length}) {`,
          "  throw new Error('a table is missing')",
          '}',
          '',
        ].join('\n'),
      },
      packages: names.map(name => `@wearjs/plugin-${name}`),
    })
    try {
      const { code } = buildDeviceBundleDetailed(project, {
        entry: path.join(project, 'app', 'tables.js'),
        minify: false,
      })
      const defined = definedBy(code)
      expect(defined.length).toBeGreaterThan(0)
      expect(
        defined.filter(name => !LOWERING_HELPERS.includes(name) && !COMPILER_HELPERS.test(name)),
      ).toEqual([])
      expect(code).not.toContain('registerPlugin(')
    } finally {
      fs.rmSync(project, { recursive: true, force: true })
    }
  })
})
