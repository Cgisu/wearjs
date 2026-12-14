/* The conformance harness for QuickJS, linked with the watchOS shell's shim
 * (WearShim.c) and the vendored engine. It creates the engine as the shell
 * does, evaluates the files of each run folder in the order of its order.txt
 * and serves the host operations the scripts queue: a `conformance.call` is
 * a call of a global through wear_call_*, the path the shell's calls take;
 * every other operation is handed to the driver's __conformanceHost. It
 * knows nothing of plugins, payloads or timers.
 *
 * Usage: harness <stack KiB> <run folder>...
 * Each folder gets `actual.json` (the transcript, or the failure message)
 * and one line on standard output: "<folder> done" or "<folder> fail".
 */
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "WearShim.h"

#define MAX_OPERATIONS 200000
#define MAX_FILES 16

/* One host operation: its name and payloads, each with its length. */
typedef struct {
  int count; /* the name and the payloads */
  char *text[WEAR_HOST_MAX_ARGS + 1];
  size_t length[WEAR_HOST_MAX_ARGS + 1];
} Operation;

static Operation *queue = NULL;
static size_t queue_head = 0, queue_size = 0, queue_capacity = 0;

static char *copy(const char *text, size_t length) {
  char *out = malloc(length + 1);
  memcpy(out, text, length);
  out[length] = 0;
  return out;
}

static void free_operation(Operation *op) {
  for (int i = 0; i < op->count; i++) free(op->text[i]);
}

static void clear_queue(void) {
  for (size_t i = queue_head; i < queue_size; i++) free_operation(&queue[i]);
  queue_head = queue_size = 0;
}

/* __wearHost: every operation is queued; the script gets no answer. */
static char *host(const char *name, int argc, const char *const *argv, const size_t *lengths) {
  if (queue_size == queue_capacity) {
    if (queue_head > 0) {
      memmove(queue, queue + queue_head, (queue_size - queue_head) * sizeof(Operation));
      queue_size -= queue_head;
      queue_head = 0;
    }
    if (queue_size == queue_capacity) {
      queue_capacity = queue_capacity == 0 ? 64 : queue_capacity * 2;
      queue = realloc(queue, queue_capacity * sizeof(Operation));
    }
  }
  Operation *op = &queue[queue_size++];
  op->count = argc + 1;
  op->text[0] = copy(name, strlen(name));
  op->length[0] = strlen(name);
  for (int i = 0; i < argc; i++) {
    op->text[i + 1] = copy(argv[i], lengths[i]);
    op->length[i + 1] = lengths[i];
  }
  return NULL;
}

static char *read_file(const char *path, size_t *length) {
  FILE *file = fopen(path, "rb");
  if (file == NULL) return NULL;
  fseek(file, 0, SEEK_END);
  long size = ftell(file);
  fseek(file, 0, SEEK_SET);
  char *text = malloc((size_t)size + 1);
  size_t got = fread(text, 1, (size_t)size, file);
  fclose(file);
  text[got] = 0;
  if (length != NULL) *length = got;
  return text;
}

/* A call of the global `name` with strings as they are (raw) or with
 * arguments typed by their first two characters (s: n: b: u:). Returns the
 * error message (to be freed) or NULL; a name that is not a function is
 * skipped. */
static char *call(void *engine, const char *name, int argc, char *const *argv, const size_t *lengths,
                  int typed) {
  wear_call *c = wear_call_begin(engine, name);
  if (c == NULL) return NULL;
  for (int i = 0; i < argc; i++) {
    if (!typed) {
      wear_call_string(c, argv[i], lengths[i]);
    } else if (strncmp(argv[i], "s:", 2) == 0) {
      wear_call_string(c, argv[i] + 2, lengths[i] - 2);
    } else if (strncmp(argv[i], "n:", 2) == 0) {
      wear_call_number(c, strtod(argv[i] + 2, NULL));
    } else if (strncmp(argv[i], "b:", 2) == 0) {
      wear_call_bool(c, argv[i][2] == '1');
    } else {
      wear_call_undefined(c);
    }
  }
  return wear_call_invoke(c);
}

typedef struct {
  const char *folder;
  char *setup[MAX_FILES];
  int setup_count;
  char *app[MAX_FILES];
  int app_count;
  void *engine;
  char *failure; /* set once the run cannot go on */
} Run;

static void fail(Run *run, const char *prefix, const char *message) {
  if (run->failure != NULL) return;
  size_t size = strlen(prefix) + strlen(message) + 3;
  run->failure = malloc(size);
  snprintf(run->failure, size, "%s: %s", prefix, message);
}

/* A call of the driver: its failure ends the run. */
static void driver(Run *run, const char *name, int argc, char *const *argv, const size_t *lengths) {
  char *error = call(run->engine, name, argc, argv, lengths, 0);
  if (error != NULL) fail(run, name, error);
  free(error);
}

/* Hands the rejections no handler took to the driver. */
static void report_rejections(Run *run) {
  char *report;
  while (run->failure == NULL && (report = wear_engine_take_rejection(run->engine)) != NULL) {
    char *argv[2] = {"conformance.rejection", report};
    size_t lengths[2] = {strlen(argv[0]), strlen(report)};
    printf("  rejection: %s\n", report);
    driver(run, "__conformanceHost", 2, argv, lengths);
    free(report);
  }
}

/* Hands an error of the app (an evaluation or a call) to the driver. */
static void report_error(Run *run, char *error) {
  if (error != NULL) {
    char *argv[2] = {"conformance.error", error};
    size_t lengths[2] = {strlen(argv[0]), strlen(error)};
    printf("  error: %s\n", error);
    driver(run, "__conformanceHost", 2, argv, lengths);
    free(error);
  }
  report_rejections(run);
}

static char *evaluate(Run *run, const char *name) {
  char path[4096];
  snprintf(path, sizeof path, "%s/%s", run->folder, name);
  char *code = read_file(path, NULL);
  if (code == NULL) return strdup("the file could not be read");
  char *error = wear_engine_eval(run->engine, code, name);
  free(code);
  return error;
}

/* Hands the bytes in use in the engine's heap to the script, with the
 * processor time of the engine's thread so far in microseconds. The reading
 * is in the measure build of the shim (WEAR_MEASURE). */
static void report_heap(Run *run) {
#ifdef WEAR_MEASURE
  struct timespec time;
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time);
  char bytes[32], micros[32];
  snprintf(bytes, sizeof bytes, "n:%zu", wear_engine_memory_used(run->engine));
  snprintf(micros, sizeof micros, "n:%lld", (long long)time.tv_sec * 1000000 + time.tv_nsec / 1000);
  char *argv[2] = {bytes, micros};
  size_t lengths[2] = {strlen(bytes), strlen(micros)};
  char *error = call(run->engine, "__conformanceHeap", 2, argv, lengths, 1);
  if (error != NULL) fail(run, "__conformanceHeap", error);
  free(error);
#else
  fail(run, "harness", "the heap is read in a build with WEAR_MEASURE");
#endif
}

/* A new engine with the setup files evaluated, then the app files. A
 * restart passes the driver's state and the snapshot to restore. */
static void start(Run *run, Operation *restart) {
  clear_queue();
  if (run->engine != NULL) wear_engine_free(run->engine);
  run->engine = wear_engine_new();
  for (int i = 0; i < run->setup_count && run->failure == NULL; i++) {
    char *error = evaluate(run, run->setup[i]);
    if (error != NULL) fail(run, run->setup[i], error);
    free(error);
  }
  if (run->failure != NULL) return;
  if (restart != NULL) {
    driver(run, "__conformanceResume", 1, &restart->text[1], &restart->length[1]);
    if (restart->count > 2 && restart->length[2] > 0) {
      report_error(run, call(run->engine, "__wearRestore", 1, &restart->text[2], &restart->length[2], 0));
    }
  }
  for (int i = 0; i < run->app_count && run->failure == NULL; i++) {
    report_error(run, evaluate(run, run->app[i]));
  }
}

static void write_result(const char *folder, const char *text, size_t length) {
  char path[4096];
  snprintf(path, sizeof path, "%s/actual.json", folder);
  FILE *file = fopen(path, "wb");
  fwrite(text, 1, length, file);
  fclose(file);
}

static int run_folder(const char *folder) {
  Run run = {0};
  run.folder = folder;
  char path[4096];
  snprintf(path, sizeof path, "%s/order.txt", folder);
  char *order = read_file(path, NULL);
  if (order == NULL) {
    printf("%s fail\n", folder);
    return 1;
  }
  int in_app = 0;
  for (char *line = strtok(order, "\n"); line != NULL; line = strtok(NULL, "\n")) {
    if (strcmp(line, "--") == 0) {
      in_app = 1;
    } else if (in_app && run.app_count < MAX_FILES) {
      run.app[run.app_count++] = line;
    } else if (!in_app && run.setup_count < MAX_FILES) {
      run.setup[run.setup_count++] = line;
    }
  }

  int done = 0;
  start(&run, NULL);
  for (int operations = 0; run.failure == NULL && !done; operations++) {
    if (operations >= MAX_OPERATIONS) {
      fail(&run, "harness", "too many host operations");
      break;
    }
    if (queue_head == queue_size) {
      driver(&run, "__conformanceIdle", 0, NULL, NULL);
      if (run.failure != NULL) break;
      if (queue_head == queue_size) {
        fail(&run, "harness", "the scenario did not finish");
        break;
      }
    }
    Operation op = queue[queue_head++];
    const char *name = op.text[0];
    if (strcmp(name, "conformance.call") == 0 && op.count >= 2) {
      report_error(&run, call(run.engine, op.text[1], op.count - 2, &op.text[2], &op.length[2], 1));
    } else if (strcmp(name, "conformance.done") == 0 && op.count >= 2) {
      write_result(folder, op.text[1], op.length[1]);
      done = 1;
    } else if (strcmp(name, "conformance.heap") == 0) {
      report_heap(&run);
    } else if (strcmp(name, "conformance.fail") == 0) {
      fail(&run, "scenario", op.count >= 2 ? op.text[1] : "failed");
    } else if (strcmp(name, "conformance.restart") == 0 && op.count >= 2) {
      start(&run, &op);
    } else {
      driver(&run, "__conformanceHost", op.count, op.text, op.length);
    }
    free_operation(&op);
  }
  if (!done) write_result(folder, run.failure, strlen(run.failure));
  printf("%s %s\n", folder, done ? "done" : "fail");
  fflush(stdout);
  free(run.failure);
  clear_queue();
  if (run.engine != NULL) wear_engine_free(run.engine);
  free(order);
  return done ? 0 : 1;
}

typedef struct {
  int count;
  char **folders;
  int failed;
} Job;

static void *run_all(void *arg) {
  Job *job = arg;
  for (int i = 0; i < job->count; i++) job->failed += run_folder(job->folders[i]);
  return NULL;
}

int main(int argc, char **argv) {
  if (argc < 3) return 2;
  wear_set_host(host);
  Job job = {argc - 2, argv + 2, 0};
  /* The engine runs on a thread with the stack the shell gives it. */
  pthread_attr_t attr;
  pthread_attr_init(&attr);
  pthread_attr_setstacksize(&attr, (size_t)atoi(argv[1]) * 1024);
  pthread_t thread;
  if (pthread_create(&thread, &attr, run_all, &job) != 0) return 2;
  pthread_join(thread, NULL);
  return job.failed == 0 ? 0 : 1;
}
