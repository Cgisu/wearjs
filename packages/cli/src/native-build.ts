import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { wearQuickJsC, wearShimC, wearShimH } from './platforms/watchos-shim'

/**
 * Builds C programs with the watchOS shell's engine for the Mac: the shim of
 * the shell (`WearShim.c`, `WearShim.h`) and the vendored QuickJS, with
 * Xcode's clang. `quickjs.c` is compiled through `WearQuickJS.c`, as in a
 * generated project. The specs that run the engine natively use it: the
 * engine limits and the conformance harness.
 */

/** The vendored QuickJS sources. */
export const QUICKJS_DIR = path.join(__dirname, '..', 'assets', 'quickjs')

/**
 * Why a native build cannot run here (not macOS, or an Xcode tool
 * that `xcrun --find` does not find), or undefined when it can.
 */
export function nativeUnavailable(tools: string[][]): string | undefined {
  if (process.platform !== 'darwin') return 'needs macOS'
  for (const args of tools) {
    if (spawnSync('xcrun', args, { stdio: 'ignore' }).status !== 0) {
      return `needs Xcode (xcrun ${args.join(' ')} failed)`
    }
  }
  return undefined
}

/**
 * The C files a project compiles for the engine, in `quickjsDir` and
 * `sourcesDir`: the vendored files without `quickjs.c`, and the wrapper
 * `WearQuickJS.c`, which includes it.
 */
export function engineSources(quickjsDir: string, sourcesDir: string): string[] {
  return [
    ...fs
      .readdirSync(quickjsDir)
      .filter(name => name.endsWith('.c') && name !== 'quickjs.c')
      .map(name => path.join(quickjsDir, name)),
    path.join(sourcesDir, 'WearQuickJS.c'),
  ]
}

/** The definition that sets the shim's limit for one entry, in milliseconds. */
export const evalLimit = (ms: number): string =>
  `-DWEAR_EVAL_LIMIT_NS=((uint64_t)${ms} * 1000000ULL)`

// The shell's 10 seconds are of the clock: on a busy machine an unoptimised
// engine or one with sanitizers needs longer for scripts that end by themselves.
const UNHURRIED_LIMIT = evalLimit(120_000)

/**
 * Compiles `program` (C files) with the shim and the vendored QuickJS into
 * `binary`. The shim's header and sources are written into `dir`, which is
 * also on the include path. `flags` are clang's: the optimisation level and
 * any definition a test build lowers a limit with. An entry has two minutes
 * unless `flags` set its limit (`evalLimit`), as the tests of the limit do.
 */
export function buildQuickJsProgram(options: {
  dir: string
  binary: string
  program: string[]
  flags: string[]
}): void {
  const { dir, binary, program, flags } = options
  fs.writeFileSync(path.join(dir, 'WearShim.h'), wearShimH)
  fs.writeFileSync(path.join(dir, 'WearShim.c'), wearShimC)
  fs.writeFileSync(path.join(dir, 'WearQuickJS.c'), wearQuickJsC)
  const version = fs.readFileSync(path.join(QUICKJS_DIR, 'VERSION'), 'utf8').trim()
  const sources = engineSources(QUICKJS_DIR, dir)
  const build = spawnSync(
    'xcrun',
    [
      'clang',
      ...(flags.some(flag => flag.startsWith('-DWEAR_EVAL_LIMIT_NS')) ? [] : [UNHURRIED_LIMIT]),
      ...flags,
      '-w',
      `-DCONFIG_VERSION="${version}"`,
      '-D_GNU_SOURCE',
      '-I',
      QUICKJS_DIR,
      '-I',
      dir,
      ...sources,
      path.join(dir, 'WearShim.c'),
      ...program,
      '-lm',
      '-lpthread',
      '-o',
      binary,
    ],
    { encoding: 'utf8', timeout: 240_000 },
  )
  if (build.status !== 0) throw new Error(`clang failed:\n${build.stderr}${build.stdout}`)
}
