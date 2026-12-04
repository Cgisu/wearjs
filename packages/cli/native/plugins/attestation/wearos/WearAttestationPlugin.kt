package wearjs.shell

/**
 * The Attestation plugin (@wearjs/plugin-attestation). The calls go to
 * WearAttestationSource (WearAttestationSource.kt): Play Integrity standard
 * requests. Its results carry integrity tokens and are never logged.
 */
object WearAttestationPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearAttestationSource(runtime.context)
    // The token provider and the calls the old script waits for are dropped
    // when a reload replaces it.
    runtime.onScriptReset { source.reset() }
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("Attestation") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
