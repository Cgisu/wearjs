/* The vendored QuickJS engine, compiled as part of this file so that the one
 * function below can reach the engine's job queue, which its public API does
 * not expose. The vendored files stay as released: the project compiles this
 * file in place of Vendor/quickjs/quickjs.c. A release that changes the queue
 * fails to compile here. */
#include "quickjs.c"

void wear_drop_pending_jobs(JSRuntime *rt);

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
