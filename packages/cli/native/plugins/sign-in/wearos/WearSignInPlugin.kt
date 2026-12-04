package wearjs.shell

/**
 * The SignIn plugin (@wearjs/plugin-sign-in). The calls go to
 * WearSignInSource (WearSignInSource.kt): Credential Manager and
 * RemoteAuthClient. Its results carry credentials and are never logged.
 * Credential Manager shows its sheet from the activity, and the sign-in
 * calls run in the activity's lifecycle scope.
 */
object WearSignInPlugin {
  fun register(runtime: WearRuntime) {
    val source = WearSignInSource(runtime.context) { runtime.activity }
    // A sign-in the old script started is dropped when a reload replaces it.
    runtime.onScriptReset { source.reset() }
    runtime.onShutdown(source::detach)
    runtime.registerPlugin("SignIn") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
}
