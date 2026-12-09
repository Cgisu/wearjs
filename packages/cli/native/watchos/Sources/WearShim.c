#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include <pthread.h>
#include "quickjs.h"
#include "WearShim.h"

/* Defined in WearQuickJS.c, which compiles the engine with access to its job
 * queue. */
void wear_drop_pending_jobs(JSRuntime *rt);

/* Also defined in WearQuickJS.c: a runtime whose allocator sets the flag when
 * it refuses an allocation. */
JSRuntime *wear_runtime_new(int *memory_refused);

/* Rejections tracked between an entry's start and the end of its drain, and
 * reports waiting to be taken; more than this many per entry are dropped. */
#define WEAR_MAX_REJECTIONS 32

typedef struct {
  JSValue promise;
  JSValue reason;
  /* The engine had refused an allocation in this entry when the promise was
   * rejected. */
  int memory_refused;
} WearRejection;

typedef struct {
  JSRuntime *rt;
  JSContext *ctx;
  uint64_t deadline;
  uint64_t eval_limit_ns;
  /* Set by the engine's allocator when it refuses an allocation; cleared at
   * the start of each entry (wear_enter). */
  int memory_refused;
  /* An entry or a job of this entry returned normally with the engine's
   * out-of-memory error left pending (wear_take_lost_error); cleared at the
   * start of each entry. */
  int memory_lost;
  WearRejection tracked[WEAR_MAX_REJECTIONS];
  int tracked_count;
  char *reports[WEAR_MAX_REJECTIONS];
  int report_count;
} WearEngine;

/* The default limits for app code: heap size and wall-clock time per entry
 * into the engine (an evaluation or a call, with the promise jobs it
 * queues). wear_set_limits changes them for the engines created after it; a
 * test build may also lower the default time limit at compile time. */
#define WEAR_MEMORY_LIMIT_BYTES ((size_t)64 * 1024 * 1024)
#ifndef WEAR_EVAL_LIMIT_NS
#define WEAR_EVAL_LIMIT_NS ((uint64_t)10 * 1000000000ULL)
#endif
/* The error of an entry that reached the time limit, whatever text the engine
 * produced; the Rhino runtime of the Wear OS shell reports the same text. */
#define WEAR_EVAL_LIMIT_MESSAGE "script exceeded the 10 second execution limit"
/* The error of an entry that ran out of memory, whatever text the engine
 * produced; the Rhino runtime of the Wear OS shell reports the same text for
 * a script over its heap budget. */
#define WEAR_MEMORY_MESSAGE "script failed: out of memory or uncatchable error"
/* The text of a rejection that no handler took because the engine ran out of
 * memory, in the form of a rejection report. */
#define WEAR_MEMORY_REPORT "Unhandled promise rejection: " WEAR_MEMORY_MESSAGE
/* The error of an entry that threw a value with no text: a symbol, or an
 * object whose conversion to text throws. */
#define WEAR_UNSHOWN_MESSAGE "uncaught exception (the value cannot be shown)"
/* Stack QuickJS may use below the point where an evaluation starts. Deeper
 * recursion, in a script or in JSON.parse of deeply nested text, fails with a
 * catchable "stack overflow" error instead of ending the process. The shells
 * evaluate on a thread with a 4 MiB stack (WearJsThread on watchOS, the
 * wear-js thread on Wear OS); on a thread with less left, the limit shrinks
 * to what that thread has (wear_stack_limit). */
#define WEAR_STACK_LIMIT_BYTES ((size_t)3 * 1024 * 1024)
/* Stack kept free below the limit: host functions run the shell's code
 * (Swift, or Kotlin through JNI) on top of the deepest JavaScript frame, and
 * some engine frames are not checked. */
#define WEAR_STACK_RESERVE_BYTES ((size_t)128 * 1024)

static wear_host_fn host_fn = NULL;

/* The limits of the next engine (wear_set_limits). */
static uint64_t next_eval_limit_ns = WEAR_EVAL_LIMIT_NS;
static size_t next_memory_limit_bytes = WEAR_MEMORY_LIMIT_BYTES;

/* The stack limit for an evaluation that starts here: WEAR_STACK_LIMIT_BYTES,
 * or less when the current thread has less stack left than that plus the
 * reserve. Never 0, which QuickJS reads as "no limit". The bounds of the
 * calling thread's stack come from the platform's thread library; where it
 * gives none, the limit is WEAR_STACK_LIMIT_BYTES. */
static size_t wear_stack_limit(void) {
  size_t limit = WEAR_STACK_LIMIT_BYTES;
  uintptr_t low = 0;
  uintptr_t high = 0;
#if defined(__APPLE__)
  pthread_t self = pthread_self();
  uintptr_t top = (uintptr_t)pthread_get_stackaddr_np(self);
  size_t size = pthread_get_stacksize_np(self);
  if (size > 0 && top > size) {
    low = top - size;
    high = top;
  }
#elif defined(__ANDROID__) || defined(__linux__)
  /* Android (bionic) and Linux: the lowest address and the size of the
   * calling thread's stack, the main thread's included. */
  pthread_attr_t attr;
  if (pthread_getattr_np(pthread_self(), &attr) == 0) {
    void *base = NULL;
    size_t size = 0;
    if (pthread_attr_getstack(&attr, &base, &size) == 0 && size > 0) {
      low = (uintptr_t)base;
      high = low + size;
    }
    pthread_attr_destroy(&attr);
  }
#endif
  uintptr_t here = (uintptr_t)__builtin_frame_address(0);
  if (high > low && here <= high && here > low) {
    size_t left = (size_t)(here - low);
    size_t usable = left > WEAR_STACK_RESERVE_BYTES ? left - WEAR_STACK_RESERVE_BYTES : 1;
    if (usable < limit) limit = usable;
  }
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

static int wear_past_deadline(WearEngine *engine) {
  return monotonic_ns() > engine->deadline;
}

void wear_set_host(wear_host_fn fn) { host_fn = fn; }

void wear_set_limits(uint64_t eval_limit_ns, size_t memory_limit_bytes) {
  next_eval_limit_ns = eval_limit_ns != 0 ? eval_limit_ns : WEAR_EVAL_LIMIT_NS;
  next_memory_limit_bytes = memory_limit_bytes != 0 ? memory_limit_bytes : WEAR_MEMORY_LIMIT_BYTES;
}

/* __wearHost(op, ...payloads): the one function the script reaches the shell
 * through. Each payload is passed with its length, so text that holds NUL
 * arrives whole; an argument that cannot be turned into a string throws. */
static JSValue js_wear_host(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
  (void)this_val;
  if (argc < 1 || host_fn == NULL) {
    return JS_NULL;
  }
  const char *op = JS_ToCString(ctx, argv[0]);
  if (op == NULL) return JS_EXCEPTION;
  const char *payloads[WEAR_HOST_MAX_ARGS];
  size_t lengths[WEAR_HOST_MAX_ARGS];
  int count = argc - 1 < WEAR_HOST_MAX_ARGS ? argc - 1 : WEAR_HOST_MAX_ARGS;
  int converted = 0;
  int failed = 0;
  for (; converted < count; converted++) {
    JSValueConst value = argv[converted + 1];
    if (JS_IsUndefined(value) || JS_IsNull(value)) {
      payloads[converted] = NULL;
      lengths[converted] = 0;
      continue;
    }
    payloads[converted] = JS_ToCStringLen(ctx, &lengths[converted], value);
    if (payloads[converted] == NULL) {
      failed = 1;
      break;
    }
  }
  JSValue ret = JS_NULL;
  if (failed) {
    ret = JS_EXCEPTION;
  } else {
    const char *argv_out[WEAR_HOST_MAX_ARGS];
    for (int i = 0; i < count; i++) argv_out[i] = payloads[i] != NULL ? payloads[i] : "";
    char *result = host_fn(op, count, argv_out, lengths);
    if (result != NULL) {
      ret = JS_NewString(ctx, result);
      free(result);
    }
  }
  for (int i = 0; i < converted; i++) {
    if (payloads[i] != NULL) JS_FreeCString(ctx, payloads[i]);
  }
  JS_FreeCString(ctx, op);
  return ret;
}

/* Keeps a promise that was rejected without a handler, and forgets it when a
 * handler is attached later in the same entry. A rejection after the deadline
 * is the interrupt of a job that ran too long, which the entry reports as its
 * own error. */
static void wear_track_rejection(JSContext *ctx, JSValueConst promise, JSValueConst reason,
                                 JS_BOOL is_handled, void *opaque) {
  WearEngine *engine = (WearEngine *)opaque;
  if (is_handled) {
    for (int i = 0; i < engine->tracked_count; i++) {
      if (JS_VALUE_GET_PTR(engine->tracked[i].promise) == JS_VALUE_GET_PTR(promise)) {
        JS_FreeValue(ctx, engine->tracked[i].promise);
        JS_FreeValue(ctx, engine->tracked[i].reason);
        engine->tracked[i] = engine->tracked[--engine->tracked_count];
        return;
      }
    }
    return;
  }
  if (wear_past_deadline(engine) || engine->tracked_count >= WEAR_MAX_REJECTIONS) return;
  engine->tracked[engine->tracked_count].promise = JS_DupValue(ctx, promise);
  engine->tracked[engine->tracked_count].reason = JS_DupValue(ctx, reason);
  engine->tracked[engine->tracked_count].memory_refused = engine->memory_refused;
  engine->tracked_count++;
}

/* Whether the exception a failed conversion left is the engine's
 * out-of-memory error; the exception is freed (defined below). */
static int wear_conversion_out_of_memory(JSContext *ctx);

/* Turns the rejections still without a handler into reports. A rejection
 * caused by running out of memory reads as the memory message, once per
 * entry: the engine's own error, or the null it throws when it cannot
 * allocate that error (known by the refused allocation that came before),
 * whatever the chain of promises it spread along. An out-of-memory error the
 * engine lost on its way along a chain (memory_lost) is reported the same
 * way, unless the entry's own error is the memory message. */
static void wear_report_rejections(WearEngine *engine, int memory_lost) {
  static const char prefix[] = "Unhandled promise rejection: ";
  int memory_reported = 0;
  for (int i = 0; i < engine->tracked_count; i++) {
    WearRejection *rejection = &engine->tracked[i];
    if (engine->report_count < WEAR_MAX_REJECTIONS) {
      const char *message = NULL;
      int out_of_memory = JS_IsNull(rejection->reason) && rejection->memory_refused;
      if (!out_of_memory) {
        message = JS_ToCString(engine->ctx, rejection->reason);
        if (message == NULL) {
          out_of_memory = wear_conversion_out_of_memory(engine->ctx);
        } else {
          out_of_memory = strcmp(message, "InternalError: out of memory") == 0;
        }
      }
      char *report = NULL;
      if (out_of_memory) {
        if (!memory_reported) report = strdup(WEAR_MEMORY_REPORT);
        memory_reported = 1;
      } else {
        const char *text = message != NULL ? message : "(a value that cannot be shown)";
        report = malloc(sizeof prefix + strlen(text));
        if (report != NULL) {
          memcpy(report, prefix, sizeof prefix - 1);
          strcpy(report + sizeof prefix - 1, text);
        }
      }
      if (report != NULL) engine->reports[engine->report_count++] = report;
      if (message != NULL) JS_FreeCString(engine->ctx, message);
    }
    JS_FreeValue(engine->ctx, rejection->promise);
    JS_FreeValue(engine->ctx, rejection->reason);
  }
  engine->tracked_count = 0;
  if (memory_lost && !memory_reported && engine->report_count < WEAR_MAX_REJECTIONS) {
    char *report = strdup(WEAR_MEMORY_REPORT);
    if (report != NULL) engine->reports[engine->report_count++] = report;
  }
}

void *wear_engine_new(void) {
  WearEngine *engine = malloc(sizeof(WearEngine));
  if (engine == NULL) {
    return NULL;
  }
  engine->deadline = UINT64_MAX;
  engine->eval_limit_ns = next_eval_limit_ns;
  engine->tracked_count = 0;
  engine->report_count = 0;
  engine->memory_refused = 0;
  engine->memory_lost = 0;
  engine->rt = wear_runtime_new(&engine->memory_refused);
  JS_SetMemoryLimit(engine->rt, next_memory_limit_bytes);
  JS_SetInterruptHandler(engine->rt, wear_interrupt, &engine->deadline);
  JS_SetHostPromiseRejectionTracker(engine->rt, wear_track_rejection, engine);
  engine->ctx = JS_NewContext(engine->rt);
  JSValue global = JS_GetGlobalObject(engine->ctx);
  JS_SetPropertyStr(engine->ctx, global, "__wearHost",
                    JS_NewCFunction(engine->ctx, js_wear_host, "__wearHost", 2));
  JS_FreeValue(engine->ctx, global);
  return engine;
}

void wear_engine_free(void *ptr) {
  WearEngine *engine = (WearEngine *)ptr;
  /* The tracked values hold objects of the context: freed first. */
  for (int i = 0; i < engine->tracked_count; i++) {
    JS_FreeValue(engine->ctx, engine->tracked[i].promise);
    JS_FreeValue(engine->ctx, engine->tracked[i].reason);
  }
  for (int i = 0; i < engine->report_count; i++) free(engine->reports[i]);
  JS_FreeContext(engine->ctx);
  JS_FreeRuntime(engine->rt);
  free(engine);
}

char *wear_engine_take_rejection(void *ptr) {
  WearEngine *engine = (WearEngine *)ptr;
  if (engine == NULL || engine->report_count == 0) return NULL;
  char *report = engine->reports[0];
  engine->report_count--;
  memmove(engine->reports, engine->reports + 1, sizeof(char *) * (size_t)engine->report_count);
  return report;
}

/* Starts an entry into the engine on the calling thread. QuickJS measures its
 * stack-overflow limit from the thread that last anchored the stack top. The
 * shell enters on one thread of its own (WearJsThread on watchOS, the wear-js
 * thread on Wear OS), but the engine is
 * created and could be called elsewhere, so the anchor is taken on every
 * entry; otherwise an entry on another thread fails as a stack overflow (see
 * JS_UpdateStackTop in quickjs.h). The limit is set from the same point, for
 * the thread that runs this entry, and the entry gets a deadline of its own. */
static void wear_enter(WearEngine *engine) {
  JS_SetMaxStackSize(engine->rt, wear_stack_limit());
  JS_UpdateStackTop(engine->rt);
  engine->deadline = monotonic_ns() + engine->eval_limit_ns;
  engine->memory_refused = 0;
  engine->memory_lost = 0;
}

/* Whether the exception a failed conversion left is the engine's
 * out-of-memory error. Nothing pending (the engine was already handling one)
 * counts as out of memory. The exception is freed. */
static int wear_conversion_out_of_memory(JSContext *ctx) {
  JSValue thrown = JS_GetException(ctx);
  if (JS_IsUninitialized(thrown) || JS_IsNull(thrown)) return 1;
  int out_of_memory = 0;
  const char *text = JS_ToCString(ctx, thrown);
  if (text != NULL) {
    out_of_memory = strcmp(text, "InternalError: out of memory") == 0;
    JS_FreeCString(ctx, text);
  } else {
    JS_FreeValue(ctx, JS_GetException(ctx));
  }
  JS_FreeValue(ctx, thrown);
  return out_of_memory;
}

/* Turns the exception of a failed entry into a malloc'd message, or returns
 * NULL when result is not an exception. Given JS_EXCEPTION, it reads the
 * exception pending on the context. The exception is freed. Once the deadline
 * has passed the message is the limit message, whatever the engine threw; the
 * engine's own out-of-memory error becomes the memory message. */
static char *wear_take_error(WearEngine *engine, JSValue result) {
  if (!JS_IsException(result)) return NULL;
  JSValue exception = JS_GetException(engine->ctx);
  char *error;
  if (wear_past_deadline(engine)) {
    error = strdup(WEAR_EVAL_LIMIT_MESSAGE);
  } else if (JS_IsNull(exception) && engine->memory_refused) {
    /* The null the engine throws when it cannot allocate the error object of
     * an out-of-memory failure. */
    error = strdup(WEAR_MEMORY_MESSAGE);
  } else {
    const char *message = JS_ToCString(engine->ctx, exception);
    if (message == NULL) {
      /* The conversion failed: out of memory, or a thrown value with no
       * text (a symbol, or an object whose toString throws). */
      error = strdup(wear_conversion_out_of_memory(engine->ctx) ? WEAR_MEMORY_MESSAGE
                                                                : WEAR_UNSHOWN_MESSAGE);
    } else {
      error = strdup(strcmp(message, "InternalError: out of memory") == 0 ? WEAR_MEMORY_MESSAGE : message);
      JS_FreeCString(engine->ctx, message);
    }
  }
  JS_FreeValue(engine->ctx, exception);
  return error;
}

/* QuickJS does not check the result of queueing a promise job: when the
 * allocation of the job is refused, the job is dropped, the call that queued
 * it returns normally and the out-of-memory error stays pending on the
 * runtime. The promise that job would have settled never settles, so a
 * rejection on its way along a chain of promises reaches neither a handler
 * nor the rejection tracker. Called after an entry or a job returned
 * normally: an error left pending then was lost that way. A lost
 * out-of-memory error sets memory_lost, which the end of the entry reports
 * as a rejection with the memory message; any other is dropped, and so is
 * one after the deadline, as the tracker drops rejections then. */
static void wear_take_lost_error(WearEngine *engine) {
  if (!JS_HasException(engine->ctx)) return;
  JSValue lost = JS_GetException(engine->ctx);
  int out_of_memory;
  if (JS_IsNull(lost)) {
    /* The null the engine throws when it cannot allocate its error object. */
    out_of_memory = engine->memory_refused;
  } else {
    const char *message = JS_ToCString(engine->ctx, lost);
    if (message == NULL) {
      out_of_memory = wear_conversion_out_of_memory(engine->ctx);
    } else {
      out_of_memory = strcmp(message, "InternalError: out of memory") == 0;
      JS_FreeCString(engine->ctx, message);
    }
  }
  JS_FreeValue(engine->ctx, lost);
  if (out_of_memory && !wear_past_deadline(engine)) engine->memory_lost = 1;
}

/* An entry that reached its deadline: its error is the limit message unless
 * it already had one, and the jobs still queued are dropped without running,
 * as the Rhino runtime of the Wear OS shell drops them with its context. A
 * job that queues its next one without end therefore ends with the entry
 * that started it instead of running again in every later entry. */
static void wear_stop_at_deadline(WearEngine *engine, char **error) {
  if (*error == NULL) *error = strdup(WEAR_EVAL_LIMIT_MESSAGE);
  wear_drop_pending_jobs(engine->rt);
}

/* Runs the queued promise jobs against the deadline of the entry that
 * queued them. A job that throws does not stop the others. The deadline is
 * checked before each job and after each job returns: once it has passed,
 * nothing more runs (wear_stop_at_deadline). Then the rejections that no
 * handler took become reports. */
static void run_pending_jobs(WearEngine *engine, char **error) {
  JSContext *job_ctx;
  while (JS_IsJobPending(engine->rt)) {
    if (wear_past_deadline(engine)) {
      wear_stop_at_deadline(engine, error);
      break;
    }
    int status = JS_ExecutePendingJob(engine->rt, &job_ctx);
    if (status == 0) break;
    if (status < 0) {
      /* Reads and frees the job's exception. */
      char *message = wear_take_error(engine, JS_EXCEPTION);
      if (*error == NULL) {
        *error = message;
      } else {
        free(message);
      }
    } else {
      wear_take_lost_error(engine);
    }
    if (wear_past_deadline(engine)) {
      wear_stop_at_deadline(engine, error);
      break;
    }
  }
  wear_report_rejections(engine, engine->memory_lost &&
                                     !(*error != NULL && strcmp(*error, WEAR_MEMORY_MESSAGE) == 0));
}

char *wear_engine_eval(void *ptr, const char *code, const char *filename) {
  WearEngine *engine = (WearEngine *)ptr;
  wear_enter(engine);
  JSValue result = JS_Eval(engine->ctx, code, strlen(code), filename, JS_EVAL_TYPE_GLOBAL);
  char *error = wear_take_error(engine, result);
  if (error == NULL) wear_take_lost_error(engine);
  JS_FreeValue(engine->ctx, result);
  /* Pending promise jobs count against the same deadline. */
  run_pending_jobs(engine, &error);
  return error;
}

/* At most this many arguments per call; the entry points take up to four. */
#define WEAR_CALL_MAX_ARGS 8

struct wear_call {
  WearEngine *engine;
  JSValue global;
  JSValue function;
  JSValue argv[WEAR_CALL_MAX_ARGS];
  int argc;
  int failed; /* an argument could not be created */
};

wear_call *wear_call_begin(void *ptr, const char *name) {
  WearEngine *engine = (WearEngine *)ptr;
  JSContext *ctx = engine->ctx;
  /* The lookup can run a getter of the global object, so it is an entry of
   * its own, with the stack anchored and a deadline. */
  wear_enter(engine);
  JSValue global = JS_GetGlobalObject(ctx);
  JSValue function = JS_GetPropertyStr(ctx, global, name);
  if (JS_IsException(function)) {
    /* A getter that threw: the name is not a function, and nothing stays
     * pending for the next entry. */
    JS_FreeValue(ctx, JS_GetException(ctx));
  }
  wear_call *call = NULL;
  if (JS_IsFunction(ctx, function)) {
    call = malloc(sizeof(wear_call));
  }
  if (call == NULL) {
    JS_FreeValue(ctx, function);
    JS_FreeValue(ctx, global);
    return NULL;
  }
  call->engine = engine;
  call->global = global;
  call->function = function;
  call->argc = 0;
  call->failed = 0;
  return call;
}

/* Adds an argument the call owns. A value past WEAR_CALL_MAX_ARGS, or one
 * that could not be created, marks the call failed; nothing is added after
 * that. */
static void wear_call_push(wear_call *call, JSValue value) {
  if (call->failed || JS_IsException(value) || call->argc >= WEAR_CALL_MAX_ARGS) {
    JS_FreeValue(call->engine->ctx, value);
    call->failed = 1;
    return;
  }
  call->argv[call->argc++] = value;
}

void wear_call_string(wear_call *call, const char *utf8, size_t length) {
  if (call == NULL) return;
  if (utf8 == NULL && length > 0) {
    call->failed = 1;
    return;
  }
  /* JS_NewStringLen copies the bytes, so the caller's buffer may be released
   * once this returns. An empty string of the shell may have no base
   * address. */
  wear_call_push(call, JS_NewStringLen(call->engine->ctx, utf8 != NULL ? utf8 : "", length));
}

void wear_call_number(wear_call *call, double value) {
  if (call == NULL) return;
  wear_call_push(call, JS_NewFloat64(call->engine->ctx, value));
}

void wear_call_bool(wear_call *call, int value) {
  if (call == NULL) return;
  wear_call_push(call, JS_NewBool(call->engine->ctx, value != 0));
}

void wear_call_undefined(wear_call *call) {
  if (call == NULL) return;
  wear_call_push(call, JS_UNDEFINED);
}

char *wear_call_invoke(wear_call *call) {
  if (call == NULL) return NULL;
  WearEngine *engine = call->engine;
  JSContext *ctx = engine->ctx;
  wear_enter(engine);
  char *error;
  if (call->failed) {
    /* Clears the exception of an argument that could not be created. */
    JS_FreeValue(ctx, JS_GetException(ctx));
    error = strdup("call arguments could not be created");
  } else {
    /* this is the global object, as for a sloppy-mode call through the
     * global name. JS_Call takes ownership of none of its values. */
    JSValue result = JS_Call(ctx, call->function, call->global, call->argc,
                             (JSValueConst *)call->argv);
    error = wear_take_error(engine, result);
    if (error == NULL) wear_take_lost_error(engine);
    JS_FreeValue(ctx, result);
  }
  for (int i = 0; i < call->argc; i++) JS_FreeValue(ctx, call->argv[i]);
  JS_FreeValue(ctx, call->function);
  JS_FreeValue(ctx, call->global);
  free(call);
  /* Pending promise jobs count against the same deadline. */
  run_pending_jobs(engine, &error);
  return error;
}

#ifdef WEAR_MEASURE
/* The measure build's sample of the engine's memory. */
size_t wear_engine_memory_used(void *ptr) {
  WearEngine *engine = (WearEngine *)ptr;
  JSMemoryUsage usage;
  JS_ComputeMemoryUsage(engine->rt, &usage);
  return (size_t)usage.memory_used_size;
}
#endif
