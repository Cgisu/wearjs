package wearjs.shell

//#wear if notifications
import android.content.Intent
//#wear end
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
//#wear if health || notifications || motion || location
import androidx.activity.result.contract.ActivityResultContracts
//#wear end
import androidx.activity.compose.setContent
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen

class MainActivity : ComponentActivity() {

  private lateinit var runtime: WearRuntime
  private val model = RenderModel()
//#wear if health || notifications || motion || location
  // Runtime permissions for the Health, Location, Motion and Notifications plugins: one launcher, registered before
  // the activity starts, answering every request that waits for its result.
  private val permissionWaiting = mutableListOf<() -> Unit>()
  private val permissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
      val waiting = permissionWaiting.toList()
      permissionWaiting.clear()
      waiting.forEach { it() }
    }
//#wear end

  override fun onCreate(savedInstanceState: Bundle?) {
    // Must run before the superclass onCreate (developer.android.com/training/wearables/apps/splash-screen).
    installSplashScreen()
    super.onCreate(savedInstanceState)
    // The runtime and the plugin sources hold the application context, never
    // this activity: some of them live in process-wide objects that outlast it.
    // What needs the activity (permission prompts, the sign-in sheet) is handed
    // over below and cleared again in WearRuntime.shutdown.
    runtime = WearRuntime(applicationContext, model)
//#wear if signIn
    // Credential Manager shows its sheet from this activity, and the sign-in
    // calls run in its lifecycle scope.
    runtime.signInActivity = this
//#wear end
//#wear if health || notifications || motion || location
    runtime.permissionPrompt = { names, done ->
      permissionWaiting.add(done)
      permissionLauncher.launch(names)
      true
    }
//#wear end
//#wear if notifications
    // A notification's tap or button opened the app: hand the choice to the script.
    // Not when the system restores the activity (savedInstanceState) or brings it back
    // from recents, where the intent is the one that started it earlier.
    if (savedInstanceState == null && (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
      WearNotificationActions.record(this, intent)
    }
//#wear end
    setContent { RenderTreeScreen(model) }
    // A debug build may find a development channel file the CLI wrote (WearDevChannel).
    runtime.start()
  }

//#wear if notifications
  // A tap or button on a notification while the activity is already running.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    WearNotificationActions.record(this, intent)
  }

//#wear end
  // The phases the JS app sees, from the Activity lifecycle
  // (developer.android.com/guide/components/activities/activity-lifecycle):
  // resumed is "active", started but not resumed is "inactive", stopped is "background".
  override fun onStart() {
    super.onStart()
    runtime.reportPhase("inactive")
  }

  override fun onResume() {
    super.onResume()
    runtime.reportPhase("active")
  }

  override fun onPause() {
    runtime.reportPhase("inactive")
    super.onPause()
  }

  override fun onStop() {
    runtime.reportPhase("background")
    super.onStop()
  }

  // The first multifunction button runs the screen's primary action
  // (developer.android.com/training/wearables/user-input/physical-buttons);
  // without one the press goes to the system as before.
  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
//#wear if buttons
    // While the script listens, the multifunction buttons are its own.
    if (runtime.buttonKey(keyCode, event)) return true
//#wear end
    if (keyCode == KeyEvent.KEYCODE_STEM_1 && event.repeatCount == 0 && model.runPrimaryAction()) {
      return true
    }
    return super.onKeyDown(keyCode, event)
  }

  override fun onDestroy() {
    // A finished activity was left on purpose: nothing is offered at the next launch.
    runtime.shutdown(discardSnapshot = isFinishing)
    super.onDestroy()
  }
}
