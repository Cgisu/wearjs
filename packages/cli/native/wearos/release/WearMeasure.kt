package wearjs.shell

/**
 * Debug and release builds record nothing. This stand-in keeps the shared
 * sources compiling for every variant (app/src/measure holds the real
 * object); each function does nothing.
 */
object WearMeasure {
  @Suppress("UNUSED_PARAMETER")
  fun milestone(name: String) {
  }

  /** Always 0: nothing is timed. */
  fun renderReceived(): Long = 0L

  @Suppress("UNUSED_PARAMETER")
  fun renderApplied(received: Long) {
  }

  fun actionSent() {
  }

  fun background() {
  }

  /** Nothing is sampled, so [read] is not kept. */
  @Suppress("UNUSED_PARAMETER")
  fun engineMemory(read: (() -> Long)?) {
  }
}
