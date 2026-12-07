/* The vendored QuickJS engine, compiled as part of this file so that the
 * functions below can reach the engine's job queue and its default allocator,
 * which its public API does not expose. The vendored files stay as released:
 * the project compiles this file in place of Vendor/quickjs/quickjs.c. A
 * release that changes the queue or the allocator fails to compile here. */
#include "quickjs.c"

void wear_drop_pending_jobs(JSRuntime *rt);
JSRuntime *wear_runtime_new(int *memory_refused);

/* The engine's allocator is the vendored one with a flag: set when an
 * allocation is refused, by the heap limit or by the system. QuickJS throws
 * null when it cannot allocate the error object of an out-of-memory error, and
 * the shim has no other way to tell that value from a script's own null. The
 * flag is the opaque pointer of the runtime's allocator state; the allocator
 * counts and limits the same bytes as the vendored one. */
static void *wear_malloc(JSMallocState *s, size_t size) {
  void *ptr = js_def_malloc(s, size);
  if (ptr == NULL) *(int *)s->opaque = 1;
  return ptr;
}

static void *wear_realloc(JSMallocState *s, void *ptr, size_t size) {
  void *result = js_def_realloc(s, ptr, size);
  /* A size of 0 frees the block and returns NULL. */
  if (result == NULL && size != 0) *(int *)s->opaque = 1;
  return result;
}

static const JSMallocFunctions wear_malloc_funcs = {
  wear_malloc,
  js_def_free,
  wear_realloc,
  js_def_malloc_usable_size,
};

/* A runtime whose allocator sets *memory_refused to 1 when it refuses an
 * allocation. The caller clears the flag, and keeps it valid for as long as
 * the runtime lives. */
JSRuntime *wear_runtime_new(int *memory_refused) {
  return JS_NewRuntime2(&wear_malloc_funcs, memory_refused);
}

/* Removes every queued promise job without running it, as JS_FreeRuntime
 * does: each job's arguments and its reference to its context are released.
 * A job queued while one is released is removed too. The promises the jobs
 * would have settled stay pending; the globals stay as they are. */
void wear_drop_pending_jobs(JSRuntime *rt) {
  while (!list_empty(&rt->job_list)) {
    JSJobEntry *e = list_entry(rt->job_list.next, JSJobEntry, link);
    list_del(&e->link);
    for (int i = 0; i < e->argc; i++) JS_FreeValueRT(rt, e->argv[i]);
    JS_FreeContext(e->realm);
    js_free_rt(rt, e);
  }
}
