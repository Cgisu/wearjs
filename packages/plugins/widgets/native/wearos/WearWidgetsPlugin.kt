package wearjs.shell

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import org.json.JSONObject

/**
 * The Widgets plugin (@wearjs/plugin-widgets): stores what the app publishes
 * where the tile and complication services read it, and asks the system to
 * draw the widget again (WearWidgetRedraws says when).
 */
object WearWidgetsPlugin {
  fun register(runtime: WearRuntime) {
    val context = runtime.context
    val store = WearWidgetsStore.of(context)
    val main = Handler(Looper.getMainLooper())
    val redraws = WearWidgetRedraws(SystemClock::elapsedRealtime) { id -> redraw(context, id) }
    val later = object : Runnable {
      override fun run() = schedule(redraws.due())
      fun schedule(wait: Long?) {
        main.removeCallbacks(this)
        if (wait != null) main.postDelayed(this, wait)
      }
    }
    runtime.onPhase(redraws::phase)
    runtime.onShutdown { main.removeCallbacks(later) }
    runtime.registerPlugin("Widgets") { method, argsJson, complete ->
      if (method != "publish" && method != "clear") {
        complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Widgets.$method is not supported"))
        return@registerPlugin
      }
      val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
      val id = args.opt("id") as? String ?: ""
      val entry = WearWidgetsTable.entry(id)
      if (entry == null) {
        complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Widgets.$method failed: this build of the app has no widget $id; run \"wear sync\""))
        return@registerPlugin
      }
      val content = if (method == "publish") WearWidgetContent.from(args.optJSONObject("content")) else null
      if (method == "publish" && (content == null || !entry.draws(content))) {
        complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Widgets.publish needs the content of the widget's template"))
        return@registerPlugin
      }
      when (store.set(id, content)) {
        WearWidgetsStore.Change.STORED -> {
          redraws.changed(id)?.let(later::schedule)
          complete(WearResult.ok)
        }
        WearWidgetsStore.Change.UNCHANGED -> complete(WearResult.ok)
        WearWidgetsStore.Change.FAILED ->
          complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Widgets.$method failed: the values could not be stored"))
      }
    }
  }

  private fun redraw(context: Context, id: String) {
    val entry = WearWidgetsTable.entry(id) ?: return
    ComplicationDataSourceUpdateRequester
      .create(context, ComponentName(context, entry.complication))
      .requestUpdateAll()
    if (entry.tile != null) {
      @Suppress("UNCHECKED_CAST")
      TileService.getUpdater(context).requestUpdate(Class.forName(entry.tile) as Class<out TileService>)
    }
  }

  /** What a tap on the complication of [entry] starts: the activity, with the open request. */
  fun tap(context: Context, entry: WearWidgetEntry): PendingIntent = PendingIntent.getActivity(
    context,
    0,
    Intent(context, MainActivity::class.java)
      // The data makes the PendingIntent of each widget its own.
      .setData(Uri.fromParts("wearwidget", entry.id, null))
      .putExtra(WearOpen.EXTRA_REQUEST, entry.openRequest())
      .putExtra(WearOpen.EXTRA_SECRET, WearOpen.secret(context))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )
}
