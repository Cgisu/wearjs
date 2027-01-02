package wearjs.shell

import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationText
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.CountDownTimeReference
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.RangedValueComplicationData
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.data.TimeDifferenceComplicationText
import androidx.wear.watchface.complications.data.TimeDifferenceStyle
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceService
import androidx.wear.watchface.complications.datasource.ComplicationDataTimeline
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.TimeInterval
import androidx.wear.watchface.complications.datasource.TimelineEntry
import java.time.Instant

/**
 * A widget on a watch face. Each widget has a service class of its own
 * (wearjs.shell.widgets), by whose name the watch face keeps it. The service
 * runs without the activity and the script: it draws what the app stored.
 */
abstract class WearWidgetComplication(private val id: String) : ComplicationDataSourceService() {
  override fun getPreviewData(type: ComplicationType): ComplicationData? {
    val entry = WearWidgetsTable.entry(id) ?: return null
    return data(entry, entry.placeholder, type, null)
  }

  override fun onComplicationRequest(request: ComplicationRequest, listener: ComplicationRequestListener) {
    val entry = WearWidgetsTable.entry(id)
    val content = entry?.let { WearWidgetsStore.of(this).contentOf(it) }
    val type = request.complicationType
    val still = if (entry == null || content == null) null else data(entry, content, type, null)
    val now = Instant.now()
    val end = content?.endsAt?.let(Instant::ofEpochMilli)
    if (entry == null || content == null || still == null || end == null || !end.isAfter(now)) {
      listener.onComplicationData(still)
      return
    }
    // The system counts down by itself and shows the finished widget from the end on.
    val running = data(entry, content, type, end) ?: still
    listener.onComplicationDataTimeline(
      ComplicationDataTimeline(still, listOf(TimelineEntry(TimeInterval(now, end), running))),
    )
  }

  /** The data of [type], counting down to [end] when there is one; null for a type the widget has not. */
  private fun data(
    entry: WearWidgetEntry,
    content: WearWidgetContent,
    type: ComplicationType,
    end: Instant?,
  ): ComplicationData? {
    val text: ComplicationText = if (end != null) {
      TimeDifferenceComplicationText.Builder(TimeDifferenceStyle.STOPWATCH, CountDownTimeReference(end)).build()
    } else {
      plain(content.text ?: content.done ?: "")
    }
    val label = plain(content.label)
    val described = if (end != null) label else plain(listOfNotNull(content.label, content.text ?: content.done, content.unit).joinToString(" "))
    val image = if (entry.icon == 0) null else MonochromaticImage.Builder(Icon.createWithResource(this, entry.icon)).build()
    val tap = WearWidgetsPlugin.tap(this, entry)
    return when (type) {
      ComplicationType.RANGED_VALUE -> RangedValueComplicationData.Builder(
        (content.progress ?: return null).toFloat(), 0f, 1f, described,
      ).setText(text).setMonochromaticImage(image).setTapAction(tap).build()
      ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(text, described)
        .setTitle(content.unit?.let(::plain) ?: if (image == null) label else null)
        .setMonochromaticImage(image).setTapAction(tap).build()
      ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(
        if (content.unit == null || end != null) text else plain("${content.text} ${content.unit}"), described,
      ).setTitle(label).setMonochromaticImage(image).setTapAction(tap).build()
      else -> null
    }
  }

  private fun plain(text: String): ComplicationText = PlainComplicationText.Builder(text).build()
}
