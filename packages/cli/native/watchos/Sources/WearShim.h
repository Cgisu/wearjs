#ifndef WEAR_SHIM_H
#define WEAR_SHIM_H

#include <stddef.h>

/* Host callback: an operation and up to WEAR_HOST_MAX_ARGS payloads, each
 * UTF-8 with its length (the data is not NUL-terminated: a payload may hold
 * NUL). An undefined or null argument is an empty payload. Returns a malloc'd
 * NUL-terminated string (freed by the shim) or NULL. A bridge request uses
 * four payloads. */
#define WEAR_HOST_MAX_ARGS 6
typedef char *(*wear_host_fn)(const char *op, int argc, const char *const *argv,
                              const size_t *lengths);

void wear_set_host(wear_host_fn fn);

void *wear_engine_new(void);
void wear_engine_free(void *engine);

/* Evaluates code; returns a malloc'd error message or NULL on success.
 * The caller frees the message. Pending promise jobs run afterwards, within
 * the same time limit. */
char *wear_engine_eval(void *engine, const char *code, const char *filename);

/* A call of a global function, built argument by argument and then invoked.
 * All four functions run on the thread that evaluates (the shell's JS
 * thread), with no other engine entry between begin and invoke. */
typedef struct wear_call wear_call;

/* Starts a call of globalThis[name]. Returns NULL when that is not a
 * function; nothing is to be freed then. */
wear_call *wear_call_begin(void *engine, const char *name);

/* utf8 may be NULL when length is 0. The bytes are copied. */
void wear_call_string(wear_call *call, const char *utf8, size_t length);
void wear_call_number(wear_call *call, double value);
void wear_call_bool(wear_call *call, int value);
void wear_call_undefined(wear_call *call);

/* Calls the function and frees the call. Returns a malloc'd error message
 * (the caller frees it) or NULL. Pending jobs run afterwards, within the same
 * time limit. More than eight arguments fail the call with "call arguments
 * could not be created", and the function is not called. */
char *wear_call_invoke(wear_call *call);

/* The next promise rejection that no handler took by the end of an entry's
 * job drain, as a malloc'd "Unhandled promise rejection: <message>" (the
 * caller frees it), or NULL when none is left. Read after each
 * wear_engine_eval and wear_call_invoke; a rejection is never an error of
 * the entry itself. */
char *wear_engine_take_rejection(void *engine);

/* The bytes the engine's heap uses (JS_ComputeMemoryUsage). Defined in the
 * measure build only (WEAR_MEASURE); no other build calls it. */
size_t wear_engine_memory_used(void *engine);

#endif
