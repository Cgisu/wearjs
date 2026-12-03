import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import {
  JS_THREAD_STACK_BYTES,
  wearPolicySwift,
  wearPolicyTestsSwift,
} from './platforms/watchos-policy'
import { wearShimC, wearShimH } from './platforms/watchos-shim'
import { wearRuntimeSwift } from './platforms/watchos-swift'

/**
 * The watchOS engine's limits, checked by running the shim, the vendored
 * QuickJS and the Foundation-only Swift natively on a Mac. The C check runs
 * the engine on a thread with the stack the shell gives it (4 MiB) and on one
 * with the 512 KiB of a dispatch-queue worker thread, unoptimised (as a debug
 * build compiles the engine) and optimised: without the shim's stack limit,
 * runaway recursion ends the process instead of failing the script. Elsewhere
 * than macOS the native steps are skipped.
 */

const QUICKJS_DIR = path.join(__dirname, '..', 'assets', 'quickjs')

const checkC = `#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "WearShim.h"

static int failures = 0;
static int depth = 0;

static char *host(const char *op, const char *payload) {
  (void)op;
  (void)payload;
  return NULL;
}

/* expect is NULL for success, otherwise a text the error message contains. */
static void check(void *engine, const char *name, const char *code, const char *expect) {
  char *error = wear_engine_eval(engine, code, name);
  int ok = expect == NULL ? error == NULL : (error != NULL && strstr(error, expect) != NULL);
  printf("%s %s: %s\\n", ok ? "ok" : "FAIL", name, error ? error : "(no error)");
  if (!ok) failures++;
  free(error);
}

static void *run(void *unused) {
  (void)unused;
  wear_set_host(host);
  void *engine = wear_engine_new();
  check(engine, "runaway-recursion", "function f(n) { return f(n + 1) + 1 } f(0)", "stack overflow");
  check(engine, "caught-recursion",
        "var r = ''; try { (function g() { g() })() } catch (e) { r = String(e) }"
        " if (r.indexOf('stack overflow') < 0) throw new Error('not caught: ' + r)", NULL);
  check(engine, "nested-json-parse",
        "var s = ''; for (var i = 0; i < 300000; i++) s += '['; JSON.parse(s)", "stack overflow");
  check(engine, "nested-json-stringify",
        "var o = {}; for (var i = 0; i < 300000; i++) o = { a: o }; JSON.stringify(o)", "stack overflow");
  check(engine, "recursion-through-a-builtin",
        "function h(n) { return [1].map(function () { return h(n + 1) }) } h(0)", "stack overflow");
  char code[200];
  snprintf(code, sizeof code,
           "function d(n) { return n === 0 ? 0 : 1 + d(n - 1) } if (d(%d) !== %d) throw new Error('depth')",
           depth, depth);
  check(engine, "ordinary-recursion", code, NULL);
  check(engine, "still-usable", "globalThis.after = 1 + 1", NULL);
  wear_engine_free(engine);
  return NULL;
}

/* Usage: check <stack KiB> <recursion depth that must work> */
int main(int argc, char **argv) {
  if (argc < 3) return 2;
  depth = atoi(argv[2]);
  pthread_attr_t attr;
  pthread_attr_init(&attr);
  pthread_attr_setstacksize(&attr, (size_t)atoi(argv[1]) * 1024);
  pthread_t thread;
  if (pthread_create(&thread, &attr, run, NULL) != 0) {
    printf("FAIL could not start the thread\\n");
    return 2;
  }
  pthread_join(thread, NULL);
  printf("%d failures\\n", failures);
  return failures == 0 ? 0 : 1;
}
`

/** Why a native step cannot run on this machine, or undefined when it can. */
const unavailable = (tools: string[][]): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  for (const args of tools) {
    if (spawnSync('xcrun', args, { stdio: 'ignore' }).status !== 0) {
      return `needs Xcode (xcrun ${args.join(' ')} failed)`
    }
  }
  return undefined
}

const cReason = unavailable([['--find', 'clang']])
const swiftReason = unavailable([
  ['--find', 'swiftc'],
  ['--find', 'xctest'],
])
const runC = cReason === undefined ? it : it.skip
const runSwift = swiftReason === undefined ? it : it.skip
const named = (title: string, reason: string | undefined): string =>
  reason === undefined ? title : `${title} (skipped: ${reason})`

describe('watchos engine stack', () => {
  it('limits the stack before each evaluation and anchors it on the evaluating thread', () => {
    expect(wearShimC).toContain('#define WEAR_STACK_LIMIT_BYTES ((size_t)3 * 1024 * 1024)')
    expect(wearShimC).toContain('JS_SetMaxStackSize(engine->rt, wear_stack_limit())')
    expect(wearShimC.indexOf('JS_SetMaxStackSize(engine->rt')).toBeLessThan(
      wearShimC.indexOf('JS_UpdateStackTop(engine->rt)'),
    )
  })

  it('runs the engine on a thread of its own with a 4 MiB stack', () => {
    const swift = wearRuntimeSwift()
    expect(JS_THREAD_STACK_BYTES).toBe(4 * 1024 * 1024)
    expect(swift).toContain('private let jsQueue = WearJsThread(name: "wear-js")')
    expect(swift).not.toContain('DispatchQueue(label: "wear-js")')
    expect(wearPolicySwift).toContain('thread.stackSize = WearJsThread.stackSize')
  })

  it('compiles the policy into the app and the unit tests', () => {
    const files = getPlatformDefinition('watchos').generate({
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    const paths = files.map(file => file.path)
    expect(paths).toContain('Sources/WearPolicy.swift')
    expect(paths).toContain('UnitTests/WearPolicyTests.swift')
    const yml = files.find(file => file.path === 'project.yml')!.content as string
    expect(yml).toContain(
      '      - UnitTests\n      - Sources/RenderTree.swift\n      - Sources/WearPolicy.swift\n',
    )
  })

  runC(
    named('fails deep recursion and deeply nested JSON as script errors', cReason),
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-limits-'))
      try {
        fs.writeFileSync(path.join(dir, 'WearShim.h'), wearShimH)
        fs.writeFileSync(path.join(dir, 'WearShim.c'), wearShimC)
        fs.writeFileSync(path.join(dir, 'check.c'), checkC)
        const version = fs.readFileSync(path.join(QUICKJS_DIR, 'VERSION'), 'utf8').trim()
        const sources = fs
          .readdirSync(QUICKJS_DIR)
          .filter(name => name.endsWith('.c'))
          .map(name => path.join(QUICKJS_DIR, name))
        const results: Record<string, unknown> = {}
        const expected: Record<string, unknown> = {}
        // -O0 is how a debug build compiles the engine; its frames are about ten times larger.
        for (const level of ['-O0', '-Os']) {
          const binary = path.join(dir, `check${level}`)
          const build = spawnSync(
            'xcrun',
            [
              'clang',
              level,
              '-w',
              `-DCONFIG_VERSION="${version}"`,
              '-D_GNU_SOURCE',
              '-I',
              QUICKJS_DIR,
              '-I',
              dir,
              ...sources,
              path.join(dir, 'WearShim.c'),
              path.join(dir, 'check.c'),
              '-lm',
              '-lpthread',
              '-o',
              binary,
            ],
            { encoding: 'utf8', timeout: 240_000 },
          )
          if (build.status !== 0) throw new Error(`clang failed:\n${build.stderr}${build.stdout}`)
          // The shell's thread, where ordinary recursion must reach a useful depth,
          // and a worker-thread stack, where the limit shrinks to what is left.
          const depth = level === '-O0' ? 150 : 1500
          for (const [stackKiB, works] of [
            [JS_THREAD_STACK_BYTES / 1024, depth],
            [512, 10],
          ]) {
            const key = `${level} ${stackKiB} KiB`
            const run = spawnSync(binary, [String(stackKiB), String(works)], {
              encoding: 'utf8',
              timeout: 120_000,
            })
            results[key] = { status: run.status, signal: run.signal, output: run.stdout }
            expected[key] = {
              status: 0,
              signal: null,
              output: expect.stringContaining('\n0 failures'),
            }
          }
        }
        expect(results).toEqual(expected)
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )

  runSwift(
    named('runs the Swift policy tests on the host', swiftReason),
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-policy-tests-'))
      try {
        fs.writeFileSync(path.join(dir, 'WearPolicy.swift'), wearPolicySwift)
        fs.writeFileSync(path.join(dir, 'WearPolicyTests.swift'), wearPolicyTestsSwift)
        const bundle = path.join(dir, 'Policy.xctest')
        fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true })
        fs.writeFileSync(
          path.join(bundle, 'Contents', 'Info.plist'),
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<plist version="1.0"><dict>' +
            '<key>CFBundleIdentifier</key><string>dev.wearjs.policytests</string>' +
            '<key>CFBundleExecutable</key><string>Policy</string>' +
            '<key>CFBundlePackageType</key><string>BNDL</string>' +
            '</dict></plist>\n',
        )
        const platform = spawnSync('xcrun', ['--sdk', 'macosx', '--show-sdk-platform-path'], {
          encoding: 'utf8',
        }).stdout.trim()
        const frameworks = path.join(platform, 'Developer', 'Library', 'Frameworks')
        const libraries = path.join(platform, 'Developer', 'usr', 'lib')
        const build = spawnSync(
          'xcrun',
          [
            '-sdk',
            'macosx',
            'swiftc',
            '-parse-as-library',
            '-module-name',
            'Policy',
            '-F',
            frameworks,
            '-I',
            libraries,
            '-L',
            libraries,
            '-framework',
            'XCTest',
            '-Xlinker',
            '-bundle',
            '-Xlinker',
            '-rpath',
            '-Xlinker',
            frameworks,
            '-Xlinker',
            '-rpath',
            '-Xlinker',
            libraries,
            path.join(dir, 'WearPolicy.swift'),
            path.join(dir, 'WearPolicyTests.swift'),
            '-o',
            path.join(bundle, 'Contents', 'MacOS', 'Policy'),
          ],
          { encoding: 'utf8', timeout: 240_000 },
        )
        if (build.status !== 0) throw new Error(`swiftc failed:\n${build.stderr}${build.stdout}`)
        const run = spawnSync('xcrun', ['xctest', bundle], { encoding: 'utf8', timeout: 60_000 })
        const output = `${run.stdout}${run.stderr}`
        const summary = /Executed (\d+) tests?, with (\d+) failures?/.exec(output)
        if (run.status !== 0 || !summary) throw new Error(`xctest failed:\n${output}`)
        const declared = [...wearPolicyTestsSwift.matchAll(/^ {2}func (test\w+)\(/gm)].length
        expect({ executed: Number(summary[1]), failures: Number(summary[2]) }).toEqual({
          executed: declared,
          failures: 0,
        })
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )
})
