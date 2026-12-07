/* The JNI layer between the Wear OS shell (WearEngine.kt, object WearQuickJs)
 * and the QuickJS shim the watchOS shell compiles as well (WearShim.h). It
 * holds no engine logic: each native hands its values to one function of the
 * shim, as WearRuntime.swift does on watchOS. Text crosses as UTF-8 byte
 * arrays in both directions, so text that holds NUL or characters outside the
 * Basic Multilingual Plane arrives whole (the string functions of JNI use
 * modified UTF-8). The natives are registered in JNI_OnLoad.
 *
 * libwearjs.so is built from this file, the shim and the vendored QuickJS by
 * scripts/build-wearos-engine.mjs, and the CLI ships the result. */
#include <jni.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "WearShim.h"

#define WEAR_JNI_CLASS "wearjs/shell/WearQuickJs"

/* The text of WEAR_MEMORY_MESSAGE in WearShim.c, for a copy that could not be
 * made before the engine was entered. */
static const char memory_message[] = "script failed: out of memory or uncatchable error";

static JavaVM *wear_vm = NULL;
static jclass wear_class = NULL;
static jclass bytes_class = NULL;
static jmethodID host_method = NULL;

/* wear_set_limits and wear_engine_new as one step: the limits are
 * process-wide settings of the shim, and engines may be created on more than
 * one thread. */
static pthread_mutex_t create_lock = PTHREAD_MUTEX_INITIALIZER;

static jbyteArray to_bytes(JNIEnv *env, const char *text, size_t length) {
  jbyteArray out = (*env)->NewByteArray(env, (jsize)length);
  if (out != NULL && length > 0) {
    (*env)->SetByteArrayRegion(env, out, 0, (jsize)length, (const jbyte *)text);
  }
  return out;
}

/* A malloc'd message of the shim as bytes, or null; the message is freed. */
static jbyteArray take_message(JNIEnv *env, char *message) {
  if (message == NULL) return NULL;
  jbyteArray out = to_bytes(env, message, strlen(message));
  free(message);
  return out;
}

/* A byte array copied into a malloc'd NUL-terminated buffer, or NULL. */
static char *copy_bytes(JNIEnv *env, jbyteArray bytes, size_t *length) {
  jsize size = bytes == NULL ? 0 : (*env)->GetArrayLength(env, bytes);
  char *out = malloc((size_t)size + 1);
  if (out == NULL) return NULL;
  if (size > 0) (*env)->GetByteArrayRegion(env, bytes, 0, size, (jbyte *)out);
  out[size] = 0;
  if (length != NULL) *length = (size_t)size;
  return out;
}

/* The shim's host callback: WearQuickJs.host(op, payloads), on the thread
 * that runs the script. An exception of the Kotlin side is cleared and the
 * script receives null; WearQuickJs.host logs it. */
static char *wear_host(const char *op, int argc, const char *const *argv, const size_t *lengths) {
  JNIEnv *env = NULL;
  if ((*wear_vm)->GetEnv(wear_vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return NULL;
  if ((*env)->PushLocalFrame(env, argc + 4) != 0) {
    /* No room for the references: the script gets a host error. */
    (*env)->ExceptionClear(env);
    return NULL;
  }
  char *out = NULL;
  jbyteArray jop = to_bytes(env, op, strlen(op));
  jobjectArray payloads = (*env)->NewObjectArray(env, argc, bytes_class, NULL);
  int complete = jop != NULL && payloads != NULL;
  for (int i = 0; complete && i < argc; i++) {
    jbyteArray item = to_bytes(env, argv[i], lengths[i]);
    if (item == NULL) {
      complete = 0;
      break;
    }
    (*env)->SetObjectArrayElement(env, payloads, i, item);
    (*env)->DeleteLocalRef(env, item);
  }
  if (complete) {
    jbyteArray result =
        (jbyteArray)(*env)->CallStaticObjectMethod(env, wear_class, host_method, jop, payloads);
    if ((*env)->ExceptionCheck(env)) {
      (*env)->ExceptionClear(env);
      result = NULL;
    }
    if (result != NULL) out = copy_bytes(env, result, NULL);
  } else if ((*env)->ExceptionCheck(env)) {
    (*env)->ExceptionClear(env);
  }
  (*env)->PopLocalFrame(env, NULL);
  return out;
}

static jlong n_new_engine(JNIEnv *env, jclass cls, jlong eval_limit_ns, jlong memory_limit_bytes) {
  (void)env;
  (void)cls;
  pthread_mutex_lock(&create_lock);
  wear_set_limits(eval_limit_ns > 0 ? (uint64_t)eval_limit_ns : 0,
                  memory_limit_bytes > 0 ? (size_t)memory_limit_bytes : 0);
  void *engine = wear_engine_new();
  /* Later engines of the shim get its defaults unless they ask otherwise. */
  wear_set_limits(0, 0);
  pthread_mutex_unlock(&create_lock);
  return (jlong)(intptr_t)engine;
}

static void n_free_engine(JNIEnv *env, jclass cls, jlong engine) {
  (void)env;
  (void)cls;
  if (engine != 0) wear_engine_free((void *)(intptr_t)engine);
}

static jbyteArray n_eval(JNIEnv *env, jclass cls, jlong engine, jbyteArray code, jstring filename) {
  (void)cls;
  char *text = copy_bytes(env, code, NULL);
  if (text == NULL) return to_bytes(env, memory_message, sizeof memory_message - 1);
  const char *name = (*env)->GetStringUTFChars(env, filename, NULL);
  if (name == NULL) {
    /* Out of memory: nothing runs, and no exception stays pending while
     * the script would call the host. */
    (*env)->ExceptionClear(env);
    free(text);
    return to_bytes(env, memory_message, sizeof memory_message - 1);
  }
  char *error = wear_engine_eval((void *)(intptr_t)engine, text, name);
  (*env)->ReleaseStringUTFChars(env, filename, name);
  free(text);
  return take_message(env, error);
}

static jlong n_call_begin(JNIEnv *env, jclass cls, jlong engine, jstring name) {
  (void)cls;
  const char *text = (*env)->GetStringUTFChars(env, name, NULL);
  if (text == NULL) return 0;
  wear_call *call = wear_call_begin((void *)(intptr_t)engine, text);
  (*env)->ReleaseStringUTFChars(env, name, text);
  return (jlong)(intptr_t)call;
}

static void n_call_string(JNIEnv *env, jclass cls, jlong call, jbyteArray value) {
  (void)cls;
  jsize size = value == NULL ? 0 : (*env)->GetArrayLength(env, value);
  jbyte *bytes = size > 0 ? (*env)->GetByteArrayElements(env, value, NULL) : NULL;
  /* The shim copies the bytes; without them (NULL for a length above 0, out
   * of memory) it fails the call, and the call still ends in callInvoke. */
  if (size > 0 && bytes == NULL) (*env)->ExceptionClear(env);
  wear_call_string((wear_call *)(intptr_t)call, (const char *)bytes, (size_t)size);
  if (bytes != NULL) (*env)->ReleaseByteArrayElements(env, value, bytes, JNI_ABORT);
}

static void n_call_number(JNIEnv *env, jclass cls, jlong call, jdouble value) {
  (void)env;
  (void)cls;
  wear_call_number((wear_call *)(intptr_t)call, value);
}

static void n_call_bool(JNIEnv *env, jclass cls, jlong call, jboolean value) {
  (void)env;
  (void)cls;
  wear_call_bool((wear_call *)(intptr_t)call, value ? 1 : 0);
}

static void n_call_undefined(JNIEnv *env, jclass cls, jlong call) {
  (void)env;
  (void)cls;
  wear_call_undefined((wear_call *)(intptr_t)call);
}

static jbyteArray n_call_invoke(JNIEnv *env, jclass cls, jlong call) {
  (void)cls;
  return take_message(env, wear_call_invoke((wear_call *)(intptr_t)call));
}

/* Ends a call without running it, for a call whose arguments the Kotlin side
 * could not finish: the call is marked failed, then freed with its values. */
static void n_call_cancel(JNIEnv *env, jclass cls, jlong call) {
  (void)env;
  (void)cls;
  wear_call *pending = (wear_call *)(intptr_t)call;
  wear_call_string(pending, NULL, 1);
  free(wear_call_invoke(pending));
}

static jbyteArray n_take_rejection(JNIEnv *env, jclass cls, jlong engine) {
  (void)cls;
  return take_message(env, wear_engine_take_rejection((void *)(intptr_t)engine));
}

/*
 * The bytes of the engine's heap. The prebuilt library is one for every
 * variant of the shell: it is compiled with WEAR_MEASURE, so the reading
 * exists in it, and only the measure variant's recorder calls it. It reads
 * the engine's memory statistics and changes nothing.
 */
static jlong n_memory_used(JNIEnv *env, jclass cls, jlong engine) {
  (void)env;
  (void)cls;
  return (jlong)wear_engine_memory_used((void *)(intptr_t)engine);
}

static const JNINativeMethod methods[] = {
    {"newEngine", "(JJ)J", (void *)n_new_engine},
    {"freeEngine", "(J)V", (void *)n_free_engine},
    {"eval", "(J[BLjava/lang/String;)[B", (void *)n_eval},
    {"callBegin", "(JLjava/lang/String;)J", (void *)n_call_begin},
    {"callString", "(J[B)V", (void *)n_call_string},
    {"callNumber", "(JD)V", (void *)n_call_number},
    {"callBool", "(JZ)V", (void *)n_call_bool},
    {"callUndefined", "(J)V", (void *)n_call_undefined},
    {"callInvoke", "(J)[B", (void *)n_call_invoke},
    {"callCancel", "(J)V", (void *)n_call_cancel},
    {"takeRejection", "(J)[B", (void *)n_take_rejection},
    {"memoryUsed", "(J)J", (void *)n_memory_used},
};

JNIEXPORT jint JNI_OnLoad(JavaVM *vm, void *reserved) {
  (void)reserved;
  JNIEnv *env = NULL;
  if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return JNI_ERR;
  wear_vm = vm;
  jclass cls = (*env)->FindClass(env, WEAR_JNI_CLASS);
  if (cls == NULL) return JNI_ERR;
  wear_class = (jclass)(*env)->NewGlobalRef(env, cls);
  jclass bytes = (*env)->FindClass(env, "[B");
  if (bytes == NULL) return JNI_ERR;
  bytes_class = (jclass)(*env)->NewGlobalRef(env, bytes);
  host_method = (*env)->GetStaticMethodID(env, cls, "host", "([B[[B)[B");
  if (host_method == NULL) return JNI_ERR;
  if ((*env)->RegisterNatives(env, cls, methods, sizeof methods / sizeof methods[0]) != 0) {
    return JNI_ERR;
  }
  wear_set_host(wear_host);
  return JNI_VERSION_1_6;
}
