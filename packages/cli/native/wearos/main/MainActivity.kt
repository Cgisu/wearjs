package wearjs.shell

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.setContent
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.Lifecycle
import androidx.wear.ambient.AmbientLifecycleObserver

class MainActivity : ComponentActivity() {

  private lateinit var runtime: WearRuntime
  private val model = RenderModel()
  // Runtime permissions the plugins ask for (WearRuntime.requestPermissions): one launcher, registered before
  // the activity starts. An activity has one request open at a time, and the system answers a second one at
  // once without asking, so a request waits until the user has answered the one before it.
  private val permissionRequests = ArrayDeque<Pair<Array<String>, () -> Unit>>()
  private val permissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
      val answered = permissionRequests.removeFirstOrNull()
      askNextPermissions()
      answered?.second?.invoke()
    }

  private fun askNextPermissions() {
    permissionRequests.firstOrNull()?.let { (names, _) -> permissionLauncher.launch(names) }
  }

  // The always-on display (wear.config.json display.alwaysOn): the system tells
  // the activity when the screen dims while it stays in front, at each update of
  // the dimmed screen, and when the screen is on again
  // (developer.android.com/training/wearables/always-on). The activity stays
  // resumed meanwhile; the script sees the phase "inactive". On Wear OS 6 an
  // app that targets API 36 stays visible while dimmed without the always-on
  // display as well, so it observes ambient mode there (wearObservesAmbient).
  /** The ambient observer, when the activity observes ambient mode. */
  private var ambientObserver: AmbientLifecycleObserver? = null

  private val ambientCallbacks = object : AmbientLifecycleObserver.AmbientLifecycleCallback {
    override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) {
      runtime.systemDimmed = true
      runtime.enterDimmed(
        WearDimmed(ambientDetails.burnInProtectionRequired, ambientDetails.deviceHasLowBitAmbient),
      )
    }

    override fun onUpdateAmbient() {
      runtime.updateDimmed()
    }

    override fun onExitAmbient() {
      runtime.systemDimmed = false
      runtime.exitDimmed(resumed = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Must run before the superclass onCreate (developer.android.com/training/wearables/apps/splash-screen).
    installSplashScreen()
    super.onCreate(savedInstanceState)
    // The runtime and the plugin sources hold the application context, never
    // this activity: some of them live in process-wide objects that outlast it.
    // What needs the activity (permission prompts, the sign-in sheet) is handed
    // over below and cleared again in WearRuntime.shutdown.
    runtime = WearRuntime(applicationContext, model)
    runtime.activity = this
    // The system logs the time from the launch to this point as "Fully drawn"
    // (developer.android.com/topic/performance/vitals/launch-time).
    runtime.onFirstRender = { reportFullyDrawn() }
    runtime.permissionPrompt = { names, done ->
      permissionRequests.addLast(Pair(names, done))
      if (permissionRequests.size == 1) askNextPermissions()
      true
    }
    // The intent that started the activity, for the plugins that read one (a
    // notification's tap or button). It is not fresh when the system restores
    // the activity (savedInstanceState) or brings it back from recents, where
    // it is the intent that started it earlier.
    val fresh = savedInstanceState == null && (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0
    runtime.deliverIntent(this, intent, fresh)
    setContent { RenderTreeScreen(model) }
    // A debug build may find a development channel file the CLI wrote (WearDevChannel).
    runtime.start()
    // Registered while the device is dimmed, the observer calls onEnterAmbient at once.
    if (wearObservesAmbient(WearGenerated.ALWAYS_ON, Build.VERSION.SDK_INT, applicationInfo.targetSdkVersion)) {
      ambientObserver = AmbientLifecycleObserver(this, mainExecutor, ambientCallbacks).also {
        lifecycle.addObserver(it)
      }
    }
  }

  // An intent for the activity while it is already running: a notification's
  // tap or button, or any other start. The activity is single top
  // (AndroidManifest.xml), so a start while it runs reaches this instance
  // and its runtime instead of making a second activity with a second engine.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    runtime.deliverIntent(this, intent, fresh = true)
  }

  // The phases the JS app sees, from the Activity lifecycle
  // (developer.android.com/guide/components/activities/activity-lifecycle):
  // resumed is "active", started but not resumed is "inactive", stopped is "background".
  // A resumed activity whose screen is dimmed is "inactive" (exitDimmed reports "active").
  override fun onStart() {
    super.onStart()
    runtime.reportPhase("inactive")
  }

  override fun onResume() {
    super.onResume()
    runtime.resumed(ambientObserver?.isAmbient)
  }

  override fun onPause() {
    runtime.reportPhase("inactive")
    super.onPause()
  }

  override fun onStop() {
    WearMeasure.background()
    runtime.reportPhase("background")
    super.onStop()
  }

  // A plugin that listens takes a key press first (the Buttons plugin, while the
  // script captures the multifunction buttons). Otherwise the first
  // multifunction button runs the screen's primary action
  // (developer.android.com/training/wearables/user-input/physical-buttons);
  // without one the press goes to the system as before.
  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
    if (runtime.keyDown(keyCode, event)) return true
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
