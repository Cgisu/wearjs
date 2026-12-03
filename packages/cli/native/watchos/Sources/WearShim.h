#ifndef WEAR_SHIM_H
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
