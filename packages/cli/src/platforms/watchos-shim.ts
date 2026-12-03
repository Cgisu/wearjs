/**
 * C sources bridging Swift and the vendored QuickJS engine. One funnel
 * function (`__wearHost`) multiplexes every host operation so the C surface
 * stays tiny; all logic lives in Swift.
 */

export const wearShimH = `#ifndef WEAR_SHIM_H
#define WEAR_SHIM_H

/* Host callback: receives an operation name and a payload, returns a
 * malloc'd string (freed by the shim) or NULL. */
typedef char *(*wear_host_fn)(const char *op, const char *payload);

void wear_set_host(wear_host_fn fn);

void *wear_engine_new(void);
void wear_engine_free(void *engine);

/* Evaluates code; returns a malloc'd error message or NULL on success.
 * The caller frees the message. Pending promise jobs run afterwards. */
char *wear_engine_eval(void *engine, const char *code, const char *filename);

#endif
`

export const wearShimC = `#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include <pthread.h>
#include "quickjs.h"
#include "WearShim.h"

typedef struct {
  JSRuntime *rt;
  JSContext *ctx;
  uint64_t deadline;
} WearEngine;

/* Limits for app code: heap size and wall-clock time per top-level eval. */
#define WEAR_MEMORY_LIMIT_BYTES ((size_t)64 * 1024 * 1024)
#define WEAR_EVAL_LIMIT_NS ((uint64_t)10 * 1000000000ULL)
/* Stack QuickJS may use below the point where an evaluation starts. Deeper
 * recursion, in a script or in JSON.parse of deeply nested text, fails with a
 * catchable "stack overflow" error instead of ending the process. The shell
 * evaluates on a thread with a 4 MiB stack (WearJsThread); on a thread with
 * less left, the limit shrinks to what that thread has (wear_stack_limit). */
#define WEAR_STACK_LIMIT_BYTES ((size_t)3 * 1024 * 1024)
/* Stack kept free below the limit: host functions run Swift code on top of the
 * deepest JavaScript frame, and some engine frames are not checked. */
#define WEAR_STACK_RESERVE_BYTES ((size_t)128 * 1024)

static wear_host_fn host_fn = NULL;

/* The stack limit for an evaluation that starts here: WEAR_STACK_LIMIT_BYTES,
 * or less when the current thread has less stack left than that plus the
 * reserve. Never 0, which QuickJS reads as "no limit". */
static size_t wear_stack_limit(void) {
  size_t limit = WEAR_STACK_LIMIT_BYTES;
#if defined(__APPLE__)
  pthread_t self = pthread_self();
  uintptr_t top = (uintptr_t)pthread_get_stackaddr_np(self);
  size_t size = pthread_get_stacksize_np(self);
  uintptr_t here = (uintptr_t)__builtin_frame_address(0);
  if (size > 0 && top > size && here <= top && here > top - size) {
    size_t left = (size_t)(here - (top - size));
    size_t usable = left > WEAR_STACK_RESERVE_BYTES ? left - WEAR_STACK_RESERVE_BYTES : 1;
    if (usable < limit) limit = usable;
  }
#endif
  return limit;
}

static uint64_t monotonic_ns(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
}

/* Returns nonzero to abort the running script once its deadline has passed. */
static int wear_interrupt(JSRuntime *rt, void *opaque) {
  (void)rt;
  uint64_t deadline = *(uint64_t *)opaque;
  return monotonic_ns() > deadline;
}

void wear_set_host(wear_host_fn fn) { host_fn = fn; }

static JSValue js_wear_host(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  (void)this_val;
  if (argc < 1 || host_fn == NULL) {
    return JS_NULL;
  }
  const char *op = JS_ToCString(ctx, argv[0]);
  const char *payload = NULL;
  if (argc > 1 && !JS_IsUndefined(argv[1]) && !JS_IsNull(argv[1])) {
    payload = JS_ToCString(ctx, argv[1]);
  }
  char *result = host_fn(op ? op : "", payload ? payload : "");
  JSValue ret = JS_NULL;
  if (result != NULL) {
    ret = JS_NewString(ctx, result);
    free(result);
  }
  if (op) JS_FreeCString(ctx, op);
  if (payload) JS_FreeCString(ctx, payload);
  return ret;
}

void *wear_engine_new(void) {
  WearEngine *engine = malloc(sizeof(WearEngine));
  if (engine == NULL) {
    return NULL;
  }
  engine->deadline = UINT64_MAX;
  engine->rt = JS_NewRuntime();
  JS_SetMemoryLimit(engine->rt, WEAR_MEMORY_LIMIT_BYTES);
  JS_SetInterruptHandler(engine->rt, wear_interrupt, &engine->deadline);
  engine->ctx = JS_NewContext(engine->rt);
  JSValue global = JS_GetGlobalObject(engine->ctx);
  JS_SetPropertyStr(engine->ctx, global, "__wearHost",
                    JS_NewCFunction(engine->ctx, js_wear_host, "__wearHost", 2));
  JS_FreeValue(engine->ctx, global);
  return engine;
}

void wear_engine_free(void *ptr) {
  WearEngine *engine = (WearEngine *)ptr;
  JS_FreeContext(engine->ctx);
  JS_FreeRuntime(engine->rt);
  free(engine);
}

static void run_pending_jobs(WearEngine *engine) {
  JSContext *job_ctx;
  while (JS_ExecutePendingJob(engine->rt, &job_ctx) > 0) {
  }
}

char *wear_engine_eval(void *ptr, const char *code, const char *filename) {
  WearEngine *engine = (WearEngine *)ptr;
  /* QuickJS measures its stack-overflow limit from the thread that last
   * anchored the stack top. The shell evaluates on one thread of its own
   * (WearJsThread), but the engine is created and could be called elsewhere,
   * so re-anchor on every entry; otherwise an eval on another thread fails as
   * a stack overflow (see JS_UpdateStackTop in quickjs.h). The limit is set
   * from the same point, for the thread that runs this call. */
  JS_SetMaxStackSize(engine->rt, wear_stack_limit());
  JS_UpdateStackTop(engine->rt);
  engine->deadline = monotonic_ns() + WEAR_EVAL_LIMIT_NS;
  JSValue result = JS_Eval(engine->ctx, code, strlen(code), filename, JS_EVAL_TYPE_GLOBAL);
  char *error = NULL;
  if (JS_IsException(result)) {
    JSValue exception = JS_GetException(engine->ctx);
    const char *message = JS_ToCString(engine->ctx, exception);
    if (message == NULL) {
      /* Interrupts and out-of-memory errors may not stringify. */
      JS_FreeValue(engine->ctx, JS_GetException(engine->ctx));
      error = strdup(monotonic_ns() > engine->deadline
                         ? "script exceeded the 10 second execution limit"
                         : "script failed: out of memory or uncatchable error");
    } else {
      error = strdup(message);
      JS_FreeCString(engine->ctx, message);
    }
    JS_FreeValue(engine->ctx, exception);
  }
  JS_FreeValue(engine->ctx, result);
  /* Pending promise jobs count against the same deadline. */
  run_pending_jobs(engine);
  return error;
}
`

export const bridgingHeader = `#include "WearShim.h"
`
