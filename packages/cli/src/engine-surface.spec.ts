import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { wearQuickJsC, wearShimC } from './platforms/watchos-shim'
import { QUICKJS_DIR, buildQuickJsProgram, engineSources, nativeUnavailable } from './native-build'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * What a script finds on the global object of the QuickJS engine the shells
 * run: the ECMAScript built-ins of the vendored engine and the shim's
 * `__wearHost`, then, after bootstrap.js, the shell's own globals, and
 * nothing else. The engine is built with the shim on the Mac; elsewhere than
 * macOS that step is skipped. QuickJS's library of system access,
 * quickjs-libc.c (files, processes, the `std` and `os` modules), is not
 * vendored and no build compiles it.
 */

/**
 * The global names of a new engine before any script: the ECMAScript
 * built-ins (Annex B's escape and unescape included), QuickJS's
 * InternalError, the global object's Symbol.toStringTag, and the shim's host
 * function. No name reaches files, processes, timers or the network.
 */
const ENGINE_GLOBALS: readonly string[] = [
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'Atomics',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'EvalError',
  'FinalizationRegistry',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'Function',
  'Infinity',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'InternalError',
  'Iterator',
  'JSON',
  'Map',
  'Math',
  'NaN',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'Reflect',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'Symbol(Symbol.toStringTag)',
  'SyntaxError',
  'TypeError',
  'URIError',
  'Uint16Array',
  'Uint32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  '__wearHost',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'eval',
  'globalThis',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'undefined',
  'unescape',
]

/**
 * The names bootstrap.js adds, of the watchOS shell here (the Wear OS one names
 * its bridge WearAndroidBridge): the platform, the bridge, the shell's entry
 * points, console, timers and fetch.
 */
const BOOTSTRAP_GLOBALS: readonly string[] = [
  'WEAR_PLATFORM',
  'WearWatchosBridge',
  '__wearFetchDone',
  '__wearOpen',
  '__wearRestore',
  '__wearTimerFire',
  'clearInterval',
  'clearTimeout',
  'console',
  'fetch',
  'setInterval',
  'setTimeout',
]

/**
 * Prints the global names (and symbols) of a new engine, then those after
 * the bootstrap script in argv[1] ran, one block each, through the host.
 */
const probeC = `#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "WearShim.h"

static char *host(const char *op, int argc, const char *const *argv, const size_t *lengths) {
  if (strcmp(op, "names") == 0 && argc == 1) {
    printf("%.*s\\n--\\n", (int)lengths[0], argv[0]);
  }
  return NULL;
}

static const char *names =
  "__wearHost('names', Object.getOwnPropertyNames(globalThis)"
  ".concat(Object.getOwnPropertySymbols(globalThis).map(String)).sort().join(','))";

int main(int argc, char **argv) {
  if (argc < 2) return 2;
  FILE *file = fopen(argv[1], "rb");
  if (!file) return 2;
  fseek(file, 0, SEEK_END);
  long size = ftell(file);
  fseek(file, 0, SEEK_SET);
  char *bootstrap = calloc((size_t)size + 1, 1);
  if (fread(bootstrap, 1, (size_t)size, file) != (size_t)size) return 2;
  fclose(file);
  wear_set_host(host);
  void *engine = wear_engine_new();
  const char *steps[3] = { names, bootstrap, names };
  for (int i = 0; i < 3; i++) {
    char *error = wear_engine_eval(engine, steps[i], i == 1 ? "bootstrap.js" : "names.js");
    if (error) {
      printf("FAIL %s\\n", error);
      return 1;
    }
  }
  wear_engine_free(engine);
  free(bootstrap);
  return 0;
}
`

const cReason = nativeUnavailable([['--find', 'clang']])
const runC = cReason === undefined ? it : it.skip

const watchosFiles = (): { path: string; content: string }[] =>
  getPlatformDefinition('watchos')
    .generate({
      plugins: workspacePlugins(),
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    .map(file => ({ path: file.path, content: file.content.toString() }))

describe('engine global surface', () => {
  it('vendors no quickjs-libc, and no build compiles it', () => {
    expect(fs.readdirSync(QUICKJS_DIR).filter(name => /libc/i.test(name))).toEqual([])
    expect(engineSources(QUICKJS_DIR, '/s').filter(file => /libc/i.test(file))).toEqual([])
    const provenance = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '..', 'assets', 'wearos-engine', 'provenance.json'),
        'utf8',
      ),
    ) as { sources: string[] }
    expect(provenance.sources.length).toBeGreaterThan(0)
    expect(provenance.sources.filter(file => /libc/i.test(file))).toEqual([])
    const build = fs.readFileSync(
      path.join(__dirname, '..', 'scripts', 'build-wearos-engine.mjs'),
      'utf8',
    )
    expect(build).not.toMatch(/libc/i)
    for (const source of [wearShimC, wearQuickJsC]) expect(source).not.toMatch(/quickjs-libc/)
    const files = watchosFiles()
    expect(files.filter(file => file.path.startsWith('Vendor/quickjs/')).length).toBeGreaterThan(0)
    expect(files.filter(file => /libc/i.test(file.path))).toEqual([])
    expect(files.filter(file => /#include\s+[<"]quickjs-libc/.test(file.content))).toEqual([])
  })

  runC(
    cReason === undefined
      ? 'offers a script the ECMAScript built-ins, __wearHost and the bootstrap globals only'
      : `offers a script the ECMAScript built-ins, __wearHost and the bootstrap globals only (skipped: ${cReason})`,
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-surface-'))
      try {
        const bootstrap = watchosFiles().find(file => file.path === 'Resources/bootstrap.js')
        expect(bootstrap).toBeDefined()
        fs.writeFileSync(path.join(dir, 'bootstrap.js'), bootstrap!.content)
        fs.writeFileSync(path.join(dir, 'probe.c'), probeC)
        const binary = path.join(dir, 'probe')
        buildQuickJsProgram({ dir, binary, program: [path.join(dir, 'probe.c')], flags: ['-O1'] })
        const run = spawnSync(binary, [path.join(dir, 'bootstrap.js')], {
          encoding: 'utf8',
          timeout: 60_000,
        })
        expect(run.status).toBe(0)
        const [before, after] = run.stdout.split('\n--\n').map(block => block.split(','))
        expect(before).toEqual([...ENGINE_GLOBALS].sort())
        expect(after).toEqual([...ENGINE_GLOBALS, ...BOOTSTRAP_GLOBALS].sort())
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )
})
