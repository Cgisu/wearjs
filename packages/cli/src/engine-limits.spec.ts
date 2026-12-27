import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { DEFAULT_CAPABILITIES } from './platforms/capabilities'
import { shellConstants, wearGeneratedSwift } from './platforms/shell-constants'
import {
  JS_THREAD_STACK_BYTES,
  wearBridgeTypesSwift,
  wearPolicySwift,
  wearPolicyTestsSwift,
} from './platforms/watchos-policy'
import { wearQuickJsC, wearShimC, wearShimH } from './platforms/watchos-shim'
import { QUICKJS_DIR, buildQuickJsProgram, evalLimit, nativeUnavailable } from './native-build'
import { wearRuntimeSwift } from './platforms/watchos-swift'
import { wearRuntimeKt } from './platforms/wearos-kotlin'
import { wearQuickJsEngineKt } from './platforms/wearos-quickjs'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The watchOS engine's limits, checked by running the shim, the vendored
 * QuickJS and the Foundation-only Swift natively on a Mac. The C check runs
 * the engine on a thread with the stack the shell gives it (4 MiB) and on one
 * with the 512 KiB of a dispatch-queue worker thread, unoptimised (as a debug
 * build compiles the engine) and optimised: without the shim's stack limit,
 * runaway recursion ends the process instead of failing the script. Elsewhere
 * than macOS the native steps are skipped.
 *
 * The same C program calls global functions through wear_call_*: argument
 * values, text that must arrive unchanged, the error message, the job drain,
 * the argument limit and the stack limit entered through a call.
 *
 * The program is also built with the address and undefined-behaviour
 * sanitizers, and a run passes only without any sanitizer report.
 */

const checkC = `#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "WearShim.h"

static int failures = 0;
static int depth = 0;
static int nul_payload_seen = 0;

/* "record" answers with the number of payloads and each length; "echo" with
 * its first payload. A NUL inside the second payload of "record" is noted. */
static char *host(const char *op, int argc, const char *const *argv, const size_t *lengths) {
  if (strcmp(op, "record") == 0) {
    char *out = malloc(16 * (WEAR_HOST_MAX_ARGS + 1));
    int at = sprintf(out, "%d", argc);
    for (int i = 0; i < argc; i++) at += sprintf(out + at, ",%zu", lengths[i]);
    if (argc > 1 && lengths[1] == 3 && memcmp(argv[1], "b\\0c", 3) == 0) nul_payload_seen = 1;
    return out;
  }
  if (strcmp(op, "echo") == 0 && argc > 0) {
    char *out = malloc(lengths[0] + 1);
    memcpy(out, argv[0], lengths[0]);
    out[lengths[0]] = 0;
    return out;
  }
  return NULL;
}

/* Takes every rejection report; returns how many there were and keeps the
 * first in first_report (freed by the caller) when it is not NULL. */
static int take_reports(void *engine, char **first_report) {
  int count = 0;
  char *report;
  if (first_report != NULL) *first_report = NULL;
  while ((report = wear_engine_take_rejection(engine)) != NULL) {
    if (first_report != NULL && *first_report == NULL) {
      *first_report = report;
    } else {
      free(report);
    }
    count++;
  }
  return count;
}

static void expect_reports(void *engine, const char *name, int expected, const char *text) {
  char *first;
  int count = take_reports(engine, &first);
  int ok = count == expected && (text == NULL || (first != NULL && strcmp(first, text) == 0));
  printf("%s %s: %d report(s), first %s\\n", ok ? "ok" : "FAIL", name, count, first ? first : "(none)");
  if (!ok) failures++;
  free(first);
}

/* expect is NULL for success, otherwise a text the error message contains. */
static void check(void *engine, const char *name, const char *code, const char *expect) {
  char *error = wear_engine_eval(engine, code, name);
  int ok = expect == NULL ? error == NULL : (error != NULL && strstr(error, expect) != NULL);
  printf("%s %s: %s\\n", ok ? "ok" : "FAIL", name, error ? error : "(no error)");
  if (!ok) failures++;
  free(error);
}

/* The same test for the result of a call. */
static void expect_error(const char *name, char *error, const char *expect) {
  int ok = expect == NULL ? error == NULL : (error != NULL && strstr(error, expect) != NULL);
  printf("%s %s: %s\\n", ok ? "ok" : "FAIL", name, error ? error : "(no error)");
  if (!ok) failures++;
  free(error);
}

/* A call that must find its function. */
static wear_call *begin(void *engine, const char *name) {
  wear_call *call = wear_call_begin(engine, name);
  if (call == NULL) {
    printf("FAIL begin %s: no function\\n", name);
    failures++;
  }
  return call;
}

/* A name that is not a function: begin returns NULL. */
static void skipped(void *engine, const char *name) {
  wear_call *call = wear_call_begin(engine, name);
  printf("%s skipped %s\\n", call == NULL ? "ok" : "FAIL", name);
  if (call != NULL) {
    failures++;
    free(wear_call_invoke(call));
  }
}

/* Scripts that define the functions the calls reach. */
static const char *functions =
    "function codes(s) { var a = []; for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i)); return a.join(',') }\\n"
    "function keep() { globalThis.got = Array.prototype.slice.call(arguments); globalThis.gotThis = this }\\n"
    "function thrower() { throw new Error('thrown by the called function') }\\n"
    "function queue() { Promise.resolve().then(function () { globalThis.jobRan = 1 }) }\\n"
    "function queueThenThrow() {\\n"
    "  Promise.resolve().then(function () { globalThis.jobBeforeThrow = 1 })\\n"
    "  throw new Error('thrown after queueing')\\n"
    "}\\n"
    "function handlerThrows() {\\n"
    "  Promise.resolve().then(function () { throw new Error('a handler threw') })\\n"
    "  Promise.resolve().then(function () { globalThis.afterHandler = 1 })\\n"
    "}\\n"
    /* A job fails, not only its promise, when the capability of the derived
     * promise throws: then() takes its constructor from the species. */
    "function Failing(executor) {\\n"
    "  var fail = function () { throw new Error('the job failed') }\\n"
    "  executor(fail, fail)\\n"
    "}\\n"
    "function jobFails() {\\n"
    "  var p = Promise.resolve(1)\\n"
    "  p.constructor = {}\\n"
    "  p.constructor[Symbol.species] = Failing\\n"
    "  p.then(function () {})\\n"
    "  Promise.resolve().then(function () { globalThis.afterFailedJob = 1 })\\n"
    "}\\n"
    "function recurse(n) { return recurse(n + 1) + 1 }\\n"
    "globalThis.notAFunction = 3\\n"
    "Object.defineProperty(globalThis, 'throwingGetter', { get: function () { throw new Error('getter') } })\\n";

static void run_calls(void *engine) {
  check(engine, "call-functions", functions, NULL);
  wear_call *call;

  /* Each argument kind arrives with its value; this is the global object. */
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_string(call, "abc", 3);
    wear_call_number(call, 1.5);
    wear_call_bool(call, 7);
    wear_call_bool(call, 0);
    wear_call_undefined(call);
    wear_call_number(call, 9007199254740991.0);
    expect_error("call-argument-kinds", wear_call_invoke(call), NULL);
  }
  check(engine, "call-argument-values",
        "if (got.length !== 6 || got[0] !== 'abc' || got[1] !== 1.5 || got[2] !== true ||"
        " got[3] !== false || got[4] !== undefined || !(4 in got) || got[5] !== 9007199254740991 ||"
        " gotThis !== globalThis) throw new Error('received ' + JSON.stringify(got))",
        NULL);

  /* Text arrives unchanged: quotes, backslash, line breaks, U+2028, U+2029, a
   * NUL inside the length, a closing script tag and an astral character. */
  static const char text[] = "\\x22\\x27\\x5c\\x0a\\x0d" "\\xe2\\x80\\xa8" "\\xe2\\x80\\xa9" "a\\0b" "</script>"
                             "\\xf0\\x9f\\x98\\x80";
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_string(call, text, sizeof text - 1);
    expect_error("call-text", wear_call_invoke(call), NULL);
  }
  check(engine, "call-text-unchanged",
        "if (codes(got[0]) !== '34,39,92,10,13,8232,8233,97,0,98,60,47,115,99,114,105,112,116,62,55357,56832')"
        " throw new Error('received ' + codes(got[0]))",
        NULL);

  /* An empty string may come without a pointer. */
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_string(call, NULL, 0);
    expect_error("call-empty-string", wear_call_invoke(call), NULL);
  }
  check(engine, "call-empty-string-received",
        "if (got.length !== 1 || got[0] !== '') throw new Error('received ' + JSON.stringify(got))", NULL);

  /* More than 1 MB, released by the caller before the call runs. */
  enum { CYCLES = 174763 };
  static const char cycle[6] = {0x22, 0x5c, 0x00, (char)0xe2, (char)0x80, (char)0xa8};
  char *big = malloc(sizeof cycle * CYCLES);
  for (int i = 0; i < CYCLES; i++) memcpy(big + i * sizeof cycle, cycle, sizeof cycle);
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_string(call, big, sizeof cycle * CYCLES);
    memset(big, 'x', sizeof cycle * CYCLES);
    free(big);
    big = NULL;
    expect_error("call-large-text", wear_call_invoke(call), NULL);
  }
  free(big);
  check(engine, "call-large-text-unchanged",
        "var s = got[0], units = [34, 92, 0, 8232]; if (s.length !== 174763 * 4) throw new Error('length ' + s.length);"
        " for (var i = 0; i < s.length; i++) if (s.charCodeAt(i) !== units[i % 4]) throw new Error('at ' + i)",
        NULL);

  /* A name that is not a function is skipped, and leaves nothing pending. */
  skipped(engine, "noSuchFunction");
  skipped(engine, "notAFunction");
  skipped(engine, "throwingGetter");
  expect_error("call-null", wear_call_invoke(NULL), NULL);
  check(engine, "usable-after-skipped", "globalThis.afterSkipped = 1", NULL);

  /* A function that throws: its message is the result. */
  if ((call = begin(engine, "thrower")) != NULL) {
    expect_error("call-throws", wear_call_invoke(call), "thrown by the called function");
  }

  /* Jobs a called function queued have run when the call returns. */
  if ((call = begin(engine, "queue")) != NULL) {
    expect_error("call-queues-a-job", wear_call_invoke(call), NULL);
  }
  check(engine, "job-ran", "if (globalThis.jobRan !== 1) throw new Error('job did not run')", NULL);
  if ((call = begin(engine, "queueThenThrow")) != NULL) {
    expect_error("call-queues-then-throws", wear_call_invoke(call), "thrown after queueing");
  }
  check(engine, "job-ran-after-throw",
        "if (globalThis.jobBeforeThrow !== 1) throw new Error('job did not run')", NULL);

  /* A handler that throws rejects its promise; the job itself succeeds. */
  if ((call = begin(engine, "handlerThrows")) != NULL) {
    expect_error("call-handler-throws", wear_call_invoke(call), NULL);
  }
  check(engine, "job-after-handler-throw",
        "if (globalThis.afterHandler !== 1) throw new Error('next job did not run')", NULL);

  /* A job that fails: its message is the result, the next job still runs and
   * the next call works. */
  if ((call = begin(engine, "jobFails")) != NULL) {
    expect_error("call-job-fails", wear_call_invoke(call), "the job failed");
  }
  check(engine, "job-after-failed-job",
        "if (globalThis.afterFailedJob !== 1) throw new Error('next job did not run')", NULL);
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_number(call, 2);
    expect_error("call-after-failed-job", wear_call_invoke(call), NULL);
  }
  check(engine, "call-after-failed-job-received", "if (got[0] !== 2) throw new Error('not called')", NULL);

  /* Eight arguments is the limit; a ninth fails the call without calling. */
  if ((call = begin(engine, "keep")) != NULL) {
    for (int i = 0; i < 8; i++) wear_call_number(call, i);
    expect_error("call-eight-arguments", wear_call_invoke(call), NULL);
  }
  check(engine, "call-eight-arguments-received",
        "if (got.length !== 8 || got[7] !== 7) throw new Error('received ' + JSON.stringify(got));"
        " globalThis.got = 'untouched'",
        NULL);
  if ((call = begin(engine, "keep")) != NULL) {
    for (int i = 0; i < 9; i++) wear_call_number(call, i);
    expect_error("call-nine-arguments", wear_call_invoke(call), "call arguments could not be created");
  }
  check(engine, "call-nine-arguments-not-called",
        "if (globalThis.got !== 'untouched') throw new Error('called with ' + JSON.stringify(got))", NULL);

  /* The stack limit holds when the engine is entered through a call. */
  if ((call = begin(engine, "recurse")) != NULL) {
    wear_call_number(call, 0);
    expect_error("call-runaway-recursion", wear_call_invoke(call), "stack overflow");
  }
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_string(call, "after", 5);
    expect_error("call-still-usable", wear_call_invoke(call), NULL);
  }
}

/* The host funnel passes each payload with its length, at most six, and an
 * undefined or null argument as an empty payload. */
static void run_host(void *engine) {
  check(engine, "host-payloads",
        "var r = __wearHost('record', 'a', 'b\\\\u0000c', undefined, null, 5);"
        " if (r !== '5,1,3,0,0,1') throw new Error('received ' + r)",
        NULL);
  printf("%s host-payload-with-nul\\n", nul_payload_seen ? "ok" : "FAIL");
  if (!nul_payload_seen) failures++;
  check(engine, "host-at-most-six-payloads",
        "var r = __wearHost('record', '1', '2', '3', '4', '5', '6', '7', '8');"
        " if (r !== '6,1,1,1,1,1,1') throw new Error('received ' + r)",
        NULL);
  check(engine, "host-text-unchanged",
        "var s = 'q\\\\u2028\\\\u2029\\\\ud83d\\\\ude00\\"\\\\\\\\'; if (__wearHost('echo', s) !== s) throw new Error('changed')",
        NULL);
  check(engine, "host-payload-that-throws",
        "var r = ''; try { __wearHost('record', Symbol('x')) } catch (e) { r = String(e) }"
        " if (r.indexOf('TypeError') < 0) throw new Error('not thrown: ' + r)",
        NULL);
}

/* A rejection that no handler took by the end of an entry's drain is
 * reported, never the entry's error; one handled within the entry is not. */
static void run_rejections(void *engine) {
  take_reports(engine, NULL);
  check(engine, "rejection-unhandled", "Promise.reject(new Error('nobody took it'))", NULL);
  expect_reports(engine, "rejection-reported", 1, "Unhandled promise rejection: Error: nobody took it");
  check(engine, "rejection-caught", "Promise.reject(new Error('caught')).catch(function () {})", NULL);
  expect_reports(engine, "rejection-caught-not-reported", 0, NULL);
  check(engine, "rejection-caught-by-a-job",
        "var late = Promise.reject(new Error('late'));"
        " Promise.resolve().then(function () { late.catch(function () {}) })",
        NULL);
  expect_reports(engine, "rejection-caught-by-a-job-not-reported", 0, NULL);
  wear_call *call;
  if ((call = begin(engine, "handlerThrows")) != NULL) {
    expect_error("rejection-of-a-handler", wear_call_invoke(call), NULL);
  }
  expect_reports(engine, "rejection-of-a-handler-reported", 1,
                 "Unhandled promise rejection: Error: a handler threw");
  /* A null that no allocation failure caused is the script's own value. */
  check(engine, "rejection-of-null", "Promise.reject(null)", NULL);
  expect_reports(engine, "rejection-of-null-reported", 1, "Unhandled promise rejection: null");
  check(engine, "rejection-of-a-string", "Promise.reject('plain text')", NULL);
  expect_reports(engine, "rejection-of-a-string-reported", 1, "Unhandled promise rejection: plain text");
  check(engine, "rejections-in-order", "Promise.reject(1); Promise.reject(2)", NULL);
  char *first;
  int count = take_reports(engine, &first);
  int ok = count == 2 && first != NULL && strcmp(first, "Unhandled promise rejection: 1") == 0;
  printf("%s rejections-in-order-reported: %d\\n", ok ? "ok" : "FAIL", count);
  if (!ok) failures++;
  free(first);
}

/* A chain of promises in which each one waits for the next, a callback that
 * returns the promise of its own next run, grows until the engine's memory
 * limit, long before the time limit. QuickJS turns the failed allocation in a
 * job into a rejection: the entry ends without an error, the rejection is
 * reported once, with the memory message, whether QuickJS could allocate its
 * error object (the rejection reads "InternalError: out of memory") or threw
 * null in its place, the chain ends there, its memory comes back and the
 * engine stays usable. Run in an engine of its own. */
static void run_memory(void) {
  void *engine = wear_engine_new();
  check(engine, "memory-chain-functions",
        "globalThis.links = 0; function cb() { links++; return Promise.resolve().then(cb) }", NULL);
  check(engine, "memory-chain", "cb()", NULL);
  expect_reports(engine, "memory-chain-reported", 1,
                 "Unhandled promise rejection: script failed: out of memory or uncatchable error");
  check(engine, "memory-chain-ended", "globalThis.before = links", NULL);
  check(engine, "memory-chain-no-more-links",
        "if (links !== before || !(links > 1000)) throw new Error('links ' + links + ', before ' + before)", NULL);
  check(engine, "memory-chain-memory-back",
        "var a = []; for (var i = 0; i < 200000; i++) a.push({ i: i, s: 'x' + i }); a = null", NULL);
  /* A job that allocates until the limit rejects its promise with the
   * engine's own error, which is reported the same way. */
  check(engine, "memory-job",
        "Promise.resolve().then(function () { var held = [];"
        " for (;;) held.push(new Array(100000).join('x') + held.length) })",
        NULL);
  expect_reports(engine, "memory-job-reported", 1,
                 "Unhandled promise rejection: script failed: out of memory or uncatchable error");
  check(engine, "memory-job-null-after", "Promise.reject(null)", NULL);
  expect_reports(engine, "memory-job-null-after-reported", 1, "Unhandled promise rejection: null");
  /* An entry whose own code runs out of memory fails with the memory message,
   * the text the Wear OS shell gives, and the engine stays usable. */
  check(engine, "memory-entry",
        "var held = []; for (;;) held.push(new Array(100000).join('x') + held.length)",
        "script failed: out of memory or uncatchable error");
  check(engine, "memory-entry-then-usable", "if (!(held.length > 10)) throw new Error('held ' + held.length); held = null", NULL);
  wear_engine_free(engine);
}

/* The same chain under memory limits from 4 to 8 MiB, 61 KiB apart, so that
 * the refused allocation falls in a different place each time. Where it is
 * the job that would carry the rejection to the next promise of the chain,
 * QuickJS drops the job and leaves its out-of-memory error pending; the
 * rejection reaches no handler and no tracker, and the shim reports the lost
 * error instead. Every limit gets the one report. */
static void run_memory_limits(void) {
  int unreported = 0;
  int limits = 0;
  for (size_t kib = 4 * 1024; kib <= 8 * 1024; kib += 61) {
    wear_set_limits(0, kib * 1024);
    void *engine = wear_engine_new();
    char *error = wear_engine_eval(engine,
        "function cb() { return Promise.resolve().then(cb) } cb()", "memory-limits");
    char *first;
    int count = take_reports(engine, &first);
    if (error != NULL || count != 1 || first == NULL ||
        strcmp(first, "Unhandled promise rejection: script failed: out of memory or uncatchable error") != 0) {
      if (unreported++ == 0) {
        printf("FAIL memory-limits: %zu KiB: %s, %d report(s), first %s\\n", kib,
               error ? error : "(no error)", count, first ? first : "(none)");
      }
    }
    limits++;
    free(error);
    free(first);
    wear_engine_free(engine);
  }
  wear_set_limits(0, 0);
  printf("%s memory-limits: %d of %d limits without the one report\\n",
         unreported == 0 ? "ok" : "FAIL", unreported, limits);
  if (unreported != 0) failures++;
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
  /* The compiler simplifies a typeof comparison with the M4 macro of quickjs.c
   * (the known report in PROVENANCE.md), so the sanitizer build passes there. */
  check(engine, "typeof-comparison", "var u; if (typeof u !== 'undefined') throw new Error('typeof')", NULL);
  run_calls(engine);
  run_host(engine);
  run_rejections(engine);
  wear_engine_free(engine);
  run_memory();
  run_memory_limits();
  return NULL;
}

#ifdef WEAR_LOWERED_LIMIT_MS
#include <time.h>

static const char *limit_message = "script exceeded the 10 second execution limit";

static double now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

/* An entry that reaches the limit: it returns within the limit plus a margin,
 * with exactly the limit message. */
static void expect_limit(const char *name, double started, char *error) {
  double took = now_ms() - started;
  int ok = error != NULL && strcmp(error, limit_message) == 0 && took < WEAR_LOWERED_LIMIT_MS + 2000;
  printf("%s %s: %s after %.0f ms\\n", ok ? "ok" : "FAIL", name, error ? error : "(no error)", took);
  if (!ok) failures++;
  free(error);
}

/* A call of keep that must return at once, with no error: the entry before it
 * left nothing queued that could run in its drain. */
static void expect_prompt_keep(void *engine, const char *name, double value) {
  wear_call *call = begin(engine, "keep");
  if (call == NULL) return;
  wear_call_number(call, value);
  double started = now_ms();
  char *error = wear_call_invoke(call);
  double took = now_ms() - started;
  int ok = error == NULL && took < WEAR_LOWERED_LIMIT_MS / 2;
  printf("%s %s: %s after %.0f ms\\n", ok ? "ok" : "FAIL", name, error ? error : "(no error)", took);
  if (!ok) failures++;
  free(error);
}

/* A chain whose callback returns the promise of its next run, the shape that
 * fills the heap: each promise waits for the next, so every link stays
 * reachable while one of them is queued. A link holds about a kilobyte, and
 * without the busy loop in each one a single round would fill the 64 MB
 * within the lowered limit; with it a round takes a few megabytes. Each round
 * stops at the limit and its queued job is dropped, so the links of a round
 * are freed and the rounds never add up to the memory limit, which would end
 * a round with a rejection report instead. Without the drop, every round
 * runs the chains of the rounds before it too, and a round within the first
 * ten reaches the memory limit. */
static void run_drop_frees_memory(void *engine) {
  take_reports(engine, NULL);
  int failed_rounds = 0;
  for (int round = 0; round < 50; round++) {
    wear_call *call = wear_call_begin(engine, "holdingChain");
    char *error = call != NULL ? wear_call_invoke(call) : strdup("no function");
    int reports = take_reports(engine, NULL);
    int ok = error != NULL && strcmp(error, limit_message) == 0 && reports == 0;
    if (!ok && failed_rounds++ == 0) {
      printf("FAIL deadline-drop-frees-memory: round %d: %s, %d report(s)\\n", round,
             error ? error : "(no error)", reports);
    }
    free(error);
  }
  if (failed_rounds == 0) {
    printf("ok deadline-drop-frees-memory: 50 rounds, each stopped at the limit\\n");
  } else {
    failures++;
  }
  /* 200000 objects held at once, in parts: under the sanitizers on a busy
   * machine a single entry that makes them all can reach the lowered limit. */
  char *error = NULL;
  for (int part = 0; part < 20 && error == NULL; part++) {
    error = wear_engine_eval(engine,
        "globalThis.held = globalThis.held || []; "
        "for (var i = 0; i < 10000; i++) held.push({ i: i, s: 'x' + held.length })", "usable");
  }
  expect_error("deadline-drop-frees-memory-then-usable", error, NULL);
  check(engine, "deadline-drop-frees-memory-held",
        "if (held.length !== 200000) throw new Error('held ' + held.length); held = null", NULL);
}

/* Built with the time limit lowered to WEAR_LOWERED_LIMIT_MS: one deadline
 * per entry covers the entry and the jobs it drains, the error of an entry
 * that reached it is the limit message, and the jobs still queued then are
 * dropped. */
static void *run_deadline(void *unused) {
  (void)unused;
  wear_set_host(host);
  void *engine = wear_engine_new();
  check(engine, "deadline-functions",
        "function spin() { for (;;) {} }\\n"
        "function spinInAJob() { Promise.resolve().then(function () { for (;;) {} }) }\\n"
        "globalThis.links = 0\\n"
        "function chain() { globalThis.links++; Promise.resolve().then(chain) }\\n"
        "function holdingChain() { for (var i = 0; i < 5000; i++) {} return Promise.resolve().then(holdingChain) }\\n"
        "function Failing(executor) { var f = function () { throw new Error('the job failed') }; executor(f, f) }\\n"
        "function failThenChain() {\\n"
        "  var p = Promise.resolve(1); p.constructor = {}; p.constructor[Symbol.species] = Failing; p.then(function () {})\\n"
        "  Promise.resolve().then(chain)\\n"
        "}\\n"
        "function keep(v) { globalThis.kept = v; globalThis.keptLinks = globalThis.links }\\n",
        NULL);
  double started = now_ms();
  expect_limit("deadline-script", started, wear_engine_eval(engine, "for (;;) {}", "spin.js"));
  check(engine, "deadline-script-then-usable", "globalThis.afterScript = 1", NULL);

  wear_call *call;
  if ((call = begin(engine, "spin")) != NULL) {
    started = now_ms();
    expect_limit("deadline-call", started, wear_call_invoke(call));
  }
  if ((call = begin(engine, "keep")) != NULL) {
    wear_call_number(call, 1);
    expect_error("deadline-call-then-usable", wear_call_invoke(call), NULL);
  }

  /* A job that loops: the job is stopped, the entry reports the limit, and the
   * interrupted job's rejection is not reported as unhandled. */
  take_reports(engine, NULL);
  if ((call = begin(engine, "spinInAJob")) != NULL) {
    started = now_ms();
    expect_limit("deadline-job", started, wear_call_invoke(call));
  }
  expect_reports(engine, "deadline-job-no-rejection-report", 0, NULL);

  /* Jobs that keep queueing the next one: the drain stops at the deadline and
   * the job still queued is dropped. The next entry returns at once and runs
   * no link, and a global set before the chain is still there. */
  check(engine, "deadline-global-before-the-chain", "globalThis.setBefore = 'kept'", NULL);
  if ((call = begin(engine, "chain")) != NULL) {
    started = now_ms();
    expect_limit("deadline-self-requeueing-chain", started, wear_call_invoke(call));
  }
  check(engine, "deadline-chain-ran", "if (!(links > 1)) throw new Error('links ' + links)", NULL);
  expect_prompt_keep(engine, "deadline-chain-dropped", 2);
  check(engine, "deadline-chain-no-link-in-the-next-entry",
        "if (keptLinks !== links) throw new Error('links ' + keptLinks + ', then ' + links)", NULL);
  check(engine, "deadline-drop-keeps-globals",
        "if (setBefore !== 'kept' || kept !== 2) throw new Error('globals ' + setBefore + ', ' + kept)", NULL);

  /* An earlier error of the entry is kept when the limit is reached later, and
   * the chain that reached it is dropped as well. */
  if ((call = begin(engine, "failThenChain")) != NULL) {
    expect_error("deadline-keeps-an-earlier-error", wear_call_invoke(call), "the job failed");
  }
  expect_prompt_keep(engine, "deadline-second-chain-dropped", 3);
  check(engine, "deadline-second-chain-no-link-in-the-next-entry",
        "if (keptLinks !== links) throw new Error('links ' + keptLinks + ', then ' + links)", NULL);

  run_drop_frees_memory(engine);
  check(engine, "deadline-still-usable", "globalThis.finalCheck = 1", NULL);
  wear_engine_free(engine);
  return NULL;
}
#endif

/* Usage: check <stack KiB> <recursion depth that must work> */
int main(int argc, char **argv) {
  if (argc < 3) return 2;
  depth = atoi(argv[2]);
  pthread_attr_t attr;
  pthread_attr_init(&attr);
  pthread_attr_setstacksize(&attr, (size_t)atoi(argv[1]) * 1024);
  pthread_t thread;
#ifdef WEAR_LOWERED_LIMIT_MS
  void *(*body)(void *) = run_deadline;
#else
  void *(*body)(void *) = run;
#endif
  if (pthread_create(&thread, &attr, body, NULL) != 0) {
    printf("FAIL could not start the thread\\n");
    return 2;
  }
  pthread_join(thread, NULL);
  printf("%d failures\\n", failures);
  return failures == 0 ? 0 : 1;
}
`

const cReason = nativeUnavailable([['--find', 'clang']])
const swiftReason = nativeUnavailable([
  ['--find', 'swiftc'],
  ['--find', 'xctest'],
])
const runC = cReason === undefined ? it : it.skip
const runSwift = swiftReason === undefined ? it : it.skip
const named = (title: string, reason: string | undefined): string =>
  reason === undefined ? title : `${title} (skipped: ${reason})`

describe('engine memory', () => {
  it('gives an entry that runs out of memory one text on each platform', () => {
    const text = 'script failed: out of memory or uncatchable error'
    expect(wearShimC).toContain(`#define WEAR_MEMORY_MESSAGE "${text}"`)
    expect(wearShimC).toContain(
      'strcmp(message, "InternalError: out of memory") == 0 ? WEAR_MEMORY_MESSAGE : message',
    )
    expect(wearQuickJsEngineKt()).toContain(`const val MEMORY_MESSAGE = "${text}"`)
    expect(wearShimC).toContain('#define WEAR_MEMORY_LIMIT_BYTES ((size_t)64 * 1024 * 1024)')
  })

  it('reports a promise that ran out of memory with the same text, known by a refused allocation', () => {
    expect(wearShimC).toContain(
      '#define WEAR_MEMORY_REPORT "Unhandled promise rejection: " WEAR_MEMORY_MESSAGE',
    )
    // The cause is a refusal by the engine's allocator, not the value null alone.
    expect(wearQuickJsC).toContain('JSRuntime *wear_runtime_new(int *memory_refused) {')
    expect(wearQuickJsC).toContain('return JS_NewRuntime2(&wear_malloc_funcs, memory_refused);')
    expect(wearShimC).toContain('engine->rt = wear_runtime_new(&engine->memory_refused);')
    expect(wearShimC).toContain('JS_IsNull(rejection->reason) && rejection->memory_refused')
    expect(wearShimC).toContain('JS_IsNull(exception) && engine->memory_refused')
    const start = wearShimC.indexOf('static void wear_enter(')
    expect(wearShimC.slice(start, wearShimC.indexOf('\n}\n', start))).toContain(
      'engine->memory_refused = 0;',
    )
  })

  it('takes the limits of a new engine from the settings, with the defaults in place of 0', () => {
    expect(wearShimH).toContain(
      'void wear_set_limits(uint64_t eval_limit_ns, size_t memory_limit_bytes);',
    )
    expect(wearShimC).toContain('static uint64_t next_eval_limit_ns = WEAR_EVAL_LIMIT_NS;')
    expect(wearShimC).toContain('static size_t next_memory_limit_bytes = WEAR_MEMORY_LIMIT_BYTES;')
    expect(wearShimC).toContain(
      'next_eval_limit_ns = eval_limit_ns != 0 ? eval_limit_ns : WEAR_EVAL_LIMIT_NS;',
    )
    expect(wearShimC).toContain(
      'next_memory_limit_bytes = memory_limit_bytes != 0 ? memory_limit_bytes : WEAR_MEMORY_LIMIT_BYTES;',
    )
    const start = wearShimC.indexOf('void *wear_engine_new(void) {')
    const create = wearShimC.slice(start, wearShimC.indexOf('\n}\n', start))
    expect(create).toContain('engine->eval_limit_ns = next_eval_limit_ns;')
    expect(create).toContain('JS_SetMemoryLimit(engine->rt, next_memory_limit_bytes);')
  })
})

describe('watchos engine job queue', () => {
  it('drops the queued jobs of an entry that reached the limit, through a wrapper of the vendored engine', () => {
    const start = wearShimC.indexOf('static void wear_stop_at_deadline(')
    expect(start).toBeGreaterThan(-1)
    const stop = wearShimC.slice(start, wearShimC.indexOf('\n}\n', start))
    expect(stop).toContain('*error = strdup(WEAR_EVAL_LIMIT_MESSAGE)')
    expect(stop).toContain('wear_drop_pending_jobs(engine->rt)')
    // Both deadline checks of the drain stop there.
    expect(wearShimC.match(/wear_stop_at_deadline\(engine, error\);\n {6}break;/g)).toHaveLength(2)
    expect(wearQuickJsC.split('\n').filter(line => line.startsWith('#include'))).toEqual([
      '#include "quickjs.c"',
    ])
    expect(wearQuickJsC).toContain('void wear_drop_pending_jobs(JSRuntime *rt) {')

    const files = getPlatformDefinition('watchos').generate({
      plugins: workspacePlugins(),
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    const content = (file: string): string | Buffer | undefined =>
      files.find(entry => entry.path === file)?.content
    // A managed file: the CLI puts its header line first.
    expect(content('Sources/WearQuickJS.c')).toContain(wearQuickJsC)
    // The vendored file is written as released and compiled only through the wrapper.
    expect(
      Buffer.compare(
        content('Vendor/quickjs/quickjs.c') as Buffer,
        fs.readFileSync(path.join(QUICKJS_DIR, 'quickjs.c')),
      ),
    ).toBe(0)
    expect(content('project.yml')).toContain(
      "      - path: Vendor/quickjs\n        includes: ['*.c', '*.h']\n        excludes: ['quickjs.c']\n",
    )
  })
})

describe('watchos engine stack', () => {
  it('limits the stack before each evaluation and anchors it on the evaluating thread', () => {
    expect(wearShimC).toContain('#define WEAR_STACK_LIMIT_BYTES ((size_t)3 * 1024 * 1024)')
    expect(wearShimC).toContain('JS_SetMaxStackSize(engine->rt, wear_stack_limit())')
    expect(wearShimC.indexOf('JS_SetMaxStackSize(engine->rt')).toBeLessThan(
      wearShimC.indexOf('JS_UpdateStackTop(engine->rt)'),
    )
  })

  it('enters an evaluation and a call the same way', () => {
    const body = (signature: string): string => {
      const start = wearShimC.indexOf(signature)
      expect(start).toBeGreaterThan(-1)
      return wearShimC.slice(start, wearShimC.indexOf('\n}\n', start))
    }
    const enter = body('static void wear_enter(WearEngine *engine)')
    const steps = [
      'JS_SetMaxStackSize(engine->rt, wear_stack_limit())',
      'JS_UpdateStackTop(engine->rt)',
      'engine->deadline = monotonic_ns() + engine->eval_limit_ns',
    ].map(step => enter.indexOf(step))
    expect(steps.every(at => at > -1)).toBe(true)
    expect([...steps].sort((a, b) => a - b)).toEqual(steps)
    for (const [signature, entry] of [
      ['char *wear_engine_eval(', 'JS_Eval('],
      ['char *wear_call_invoke(', 'JS_Call('],
      ['wear_call *wear_call_begin(', 'JS_GetPropertyStr('],
    ]) {
      const text = body(signature)
      expect(text.indexOf('wear_enter(engine);')).toBeGreaterThan(-1)
      expect(text.indexOf('wear_enter(engine);')).toBeLessThan(text.indexOf(entry))
    }
    expect(wearShimH).toContain('char *wear_engine_eval(')
  })

  it('runs the engine on a thread of its own with a 4 MiB stack', () => {
    const swift = wearRuntimeSwift()
    expect(JS_THREAD_STACK_BYTES).toBe(4 * 1024 * 1024)
    expect(swift).toContain('private let jsQueue = WearJsThread(name: "wear-js")')
    expect(swift).not.toContain('DispatchQueue(label: "wear-js")')
    expect(wearPolicySwift).toContain('thread.stackSize = WearJsThread.stackSize')
  })

  it('runs the Wear OS QuickJS engine on a thread with the same 4 MiB stack', () => {
    // The shim stops QuickJS at 3 MiB on the thread that enters it, so the
    // thread needs the 4 MiB the watchOS engine thread has.
    expect(wearQuickJsEngineKt()).toContain('const val ENGINE_STACK_BYTES = 4L * 1024 * 1024\n')
    expect(wearRuntimeKt()).toContain('    }, "wear-js", ENGINE_STACK_BYTES).start()\n')
  })

  it('compiles the policy into the app and the unit tests', () => {
    const files = getPlatformDefinition('watchos').generate({
      plugins: workspacePlugins(),
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    const paths = files.map(file => file.path)
    expect(paths).toContain('Sources/WearPolicy.swift')
    expect(paths).toContain('Sources/WearBridgeTypes.swift')
    expect(paths).toContain('Sources/WearGenerated.swift')
    expect(paths).toContain('UnitTests/WearPolicyTests.swift')
    const yml = files.find(file => file.path === 'project.yml')!.content as string
    expect(yml).toContain(
      '      - UnitTests\n      - Sources/RenderTree.swift\n      - Sources/WearPolicy.swift\n' +
        '      - Sources/WearBridgeTypes.swift\n      - Sources/WearGenerated.swift\n',
    )
  })

  /** Builds the check program with the shim and the vendored QuickJS. */
  const buildCheck = (dir: string, binary: string, flags: string[]): void => {
    fs.writeFileSync(path.join(dir, 'check.c'), checkC)
    buildQuickJsProgram({ dir, binary, program: [path.join(dir, 'check.c')], flags })
  }

  runC(
    named('fails deep recursion and deeply nested JSON as script errors', cReason),
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-limits-'))
      try {
        const results: Record<string, unknown> = {}
        const expected: Record<string, unknown> = {}
        // -O0 is how a debug build compiles the engine; its frames are about ten times larger.
        for (const level of ['-O0', '-Os']) {
          const binary = path.join(dir, `check${level}`)
          buildCheck(dir, binary, [level])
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

  runC(
    named('keeps one deadline per entry, its drain included, with one limit message', cReason),
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-deadline-'))
      try {
        // The limit lowered at compile time to 200 ms, instead of 10 real seconds.
        const binary = path.join(dir, 'check-deadline')
        buildCheck(dir, binary, ['-Os', evalLimit(200), '-DWEAR_LOWERED_LIMIT_MS=200'])
        const run = spawnSync(binary, [String(JS_THREAD_STACK_BYTES / 1024), '0'], {
          encoding: 'utf8',
          timeout: 120_000,
        })
        expect({ status: run.status, signal: run.signal, output: run.stdout }).toEqual({
          status: 0,
          signal: null,
          output: expect.stringContaining('\n0 failures'),
        })
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )

  runC(
    named('runs the same checks under the address and undefined-behaviour sanitizers', cReason),
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-sanitizers-'))
      try {
        // The one known report of the vendored release (PROVENANCE.md): the M4
        // macro shifts an int opcode left by 24 bits in resolve_labels. Only
        // that check in that function is left out; any other report fails.
        const ignorelist = path.join(dir, 'ignorelist.txt')
        fs.writeFileSync(ignorelist, '[shift-base]\nfun:resolve_labels\n')
        const sanitizers = [
          '-O1',
          '-g',
          '-fno-omit-frame-pointer',
          '-fsanitize=address,undefined',
          '-fno-sanitize-recover=all',
          `-fsanitize-ignorelist=${ignorelist}`,
        ]
        // LeakSanitizer is not available on Apple arm64 (detect_leaks=1 aborts there).
        const env = {
          ...process.env,
          ASAN_OPTIONS: 'detect_leaks=0',
          UBSAN_OPTIONS: 'print_stacktrace=1',
        }
        const limits = path.join(dir, 'check-sanitizers')
        buildCheck(dir, limits, sanitizers)
        const deadline = path.join(dir, 'check-sanitizers-deadline')
        buildCheck(dir, deadline, [...sanitizers, evalLimit(200), '-DWEAR_LOWERED_LIMIT_MS=200'])
        // -O1, because at -O0 the sanitizer's frames do not leave the 512 KiB
        // stack a useful depth and the memory checks pass the deadline. Its
        // frames are still larger than those of -Os, so the shell's thread
        // must reach the depth of the -O0 build, not the 1500 of -Os.
        const runs: [string, string, number, number][] = [
          ['limits', limits, JS_THREAD_STACK_BYTES / 1024, 150],
          ['limits', limits, 512, 10],
          ['deadline', deadline, JS_THREAD_STACK_BYTES / 1024, 0],
        ]
        const results: Record<string, unknown> = {}
        const expected: Record<string, unknown> = {}
        for (const [name, binary, stackKiB, works] of runs) {
          const key = `${name} ${stackKiB} KiB`
          const run = spawnSync(binary, [String(stackKiB), String(works)], {
            encoding: 'utf8',
            env,
            timeout: 120_000,
          })
          results[key] = {
            status: run.status,
            signal: run.signal,
            output: run.stdout,
            report: /Sanitizer|runtime error:/.test(run.stderr) ? run.stderr : null,
          }
          expected[key] = {
            status: 0,
            signal: null,
            output: expect.stringContaining('\n0 failures'),
            report: null,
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
        fs.writeFileSync(path.join(dir, 'WearBridgeTypes.swift'), wearBridgeTypesSwift)
        fs.writeFileSync(
          path.join(dir, 'WearGenerated.swift'),
          wearGeneratedSwift(shellConstants(DEFAULT_CAPABILITIES, workspacePlugins())),
        )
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
            // As a Debug build, so the rules of the development channel run too.
            '-D',
            'DEBUG',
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
            path.join(dir, 'WearBridgeTypes.swift'),
            path.join(dir, 'WearGenerated.swift'),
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
