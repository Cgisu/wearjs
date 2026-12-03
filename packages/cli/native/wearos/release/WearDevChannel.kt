package wearjs.shell

import java.io.File

/**
 * Release builds have no development channel. This stand-in keeps the shared
 * sources compiling for both variants (app/src/debug holds the real class);
 * nothing here connects anywhere.
 */
class WearDevChannel private constructor() {

  fun post(json: String) {
  }

  fun stop() {
  }

  companion object {
    const val TRANSPORT_SCRIPT = ""

    /** Always null: a release build never starts a channel. */
    @Suppress("UNUSED_PARAMETER")
    fun start(runtime: WearRuntime, directory: File): WearDevChannel? = null
  }
}
