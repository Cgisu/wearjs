package wearjs.shell

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders.Box
import androidx.wear.protolayout.LayoutElementBuilders.Column
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.protolayout.TypeBuilders.StringLayoutConstraint
import androidx.wear.protolayout.expression.DynamicBuilders.DynamicInstant
import androidx.wear.protolayout.expression.DynamicBuilders.DynamicInt32
import androidx.wear.protolayout.expression.DynamicBuilders.DynamicString
import androidx.wear.protolayout.material3.MaterialScope
import androidx.wear.protolayout.material3.ProgressIndicatorColors
import androidx.wear.protolayout.material3.Typography
import androidx.wear.protolayout.material3.circularProgressIndicator
import androidx.wear.protolayout.material3.icon
import androidx.wear.protolayout.material3.materialScope
import androidx.wear.protolayout.material3.primaryLayout
import androidx.wear.protolayout.material3.text
import androidx.wear.protolayout.types.LayoutString
import androidx.wear.protolayout.types.argb
import androidx.wear.protolayout.types.asLayoutConstraint
import androidx.wear.protolayout.types.layoutString
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders.Tile
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.ListenableFuture
import java.time.Instant

/**
 * A widget as a tile, the full screen beside the watch face. Each widget has
 * a service class of its own (wearjs.shell.widgets), by whose name the watch
 * keeps the tile. The service runs without the activity and the script: it
 * draws what the app stored. A tap anywhere opens the app.
 */
abstract class WearWidgetTile(private val id: String) : TileService() {
  override fun onTileRequest(request: RequestBuilders.TileRequest): ListenableFuture<Tile> {
    val entry = WearWidgetsTable.entry(id)
    val timeline = TimelineBuilders.Timeline.Builder()
    val tile = Tile.Builder().setResourcesVersion(version(entry))
    if (entry != null) {
      val content = WearWidgetsStore.of(this).contentOf(entry)
      val now = Instant.now()
      val end = content.endsAt?.let(Instant::ofEpochMilli)?.takeIf { it.isAfter(now) }
      // Valid until the end of the countdown; the entry without a validity stands for the rest.
      if (end != null) {
        if (countsByItself(request)) {
          timeline.addTimelineEntry(until(end, 0, layout(request, entry, content, left(end))))
        } else {
          for (step in WearWidgetMinutes.steps(now.toEpochMilli(), end.toEpochMilli())) {
            val text = minutes(step.minutes).layoutString
            timeline.addTimelineEntry(until(Instant.ofEpochMilli(step.to), step.from, layout(request, entry, content, text)))
          }
          tile.setFreshnessIntervalMillis(WearWidgetMinutes.freshness(now.toEpochMilli(), end.toEpochMilli()))
        }
      }
      timeline.addTimelineEntry(
        TimelineBuilders.TimelineEntry.Builder().setLayout(layout(request, entry, content, null)).build(),
      )
    }
    return now(tile.setTileTimeline(timeline.build()).build())
  }

  override fun onTileResourcesRequest(
    request: RequestBuilders.ResourcesRequest,
  ): ListenableFuture<ResourceBuilders.Resources> {
    val entry = WearWidgetsTable.entry(id)
    val resources = ResourceBuilders.Resources.Builder().setVersion(version(entry))
    if (entry != null && entry.icon != 0) {
      resources.addIdToImageMapping(
        ICON,
        ResourceBuilders.ImageResource.Builder().setAndroidResourceByResId(
          ResourceBuilders.AndroidImageResourceByResId.Builder().setResourceId(entry.icon).build(),
        ).build(),
      )
    }
    return now(resources.build())
  }

  private fun layout(
    request: RequestBuilders.TileRequest,
    entry: WearWidgetEntry,
    content: WearWidgetContent,
    left: LayoutString?,
  ) = androidx.wear.protolayout.LayoutElementBuilders.Layout.fromLayoutElement(
    materialScope(this, request.deviceConfiguration) {
      primaryLayout(
        titleSlot = { text(content.label.layoutString) },
        mainSlot = { main(entry, content, left) },
        onClick = open(entry),
      )
    },
  )

  private fun MaterialScope.main(entry: WearWidgetEntry, content: WearWidgetContent, left: LayoutString?): LayoutElement {
    val tint = entry.tint.argb
    if (entry.template == WearWidgetTemplate.PROGRESS) {
      val track = (entry.tint and 0x00FFFFFF or 0x40000000).argb
      val column = Column.Builder()
      if (entry.icon != 0) column.addContent(icon(protoLayoutResourceId = ICON, tintColor = tint))
      column.addContent(
        text((content.text ?: "").layoutString, typography = Typography.TITLE_MEDIUM, color = colorScheme.onSurface, maxLines = 2),
      )
      return Box.Builder().setWidth(expand()).setHeight(expand())
        .addContent(
          circularProgressIndicator(
            staticProgress = (content.progress ?: 0.0).toFloat(),
            colors = ProgressIndicatorColors(tint, track),
          ),
        )
        .addContent(column.build())
        .build()
    }
    val column = Column.Builder()
    if (entry.icon != 0) column.addContent(icon(protoLayoutResourceId = ICON, tintColor = tint))
    column.addContent(
      if (left != null) {
        text(left, typography = Typography.NUMERAL_LARGE, color = tint)
      } else {
        val value = content.text ?: content.done ?: ""
        text(
          value.layoutString,
          typography = if (value.length <= 6) Typography.NUMERAL_LARGE else Typography.TITLE_LARGE,
          color = tint,
          maxLines = 2,
        )
      },
    )
    if (content.unit != null) column.addContent(text(content.unit.layoutString, color = colorScheme.onSurfaceVariant))
    return column.build()
  }

  private fun until(
    end: Instant,
    start: Long,
    layout: androidx.wear.protolayout.LayoutElementBuilders.Layout,
  ): TimelineBuilders.TimelineEntry =
    TimelineBuilders.TimelineEntry.Builder()
      .setLayout(layout)
      .setValidity(TimelineBuilders.TimeInterval.Builder().setStartMillis(start).setEndMillis(end.toEpochMilli()).build())
      .build()

  /** Whether the system that draws the tile can count, which its schema version 1.200 brought. */
  private fun countsByItself(request: RequestBuilders.TileRequest): Boolean {
    val version = request.deviceConfiguration.rendererSchemaVersion
    return version.major > 1 || (version.major == 1 && version.minor >= 200)
  }

  /** `3 min`, in the language of the watch. */
  private fun minutes(count: Long): String =
    MeasureFormat.getInstance(resources.configuration.locales[0], MeasureFormat.FormatWidth.SHORT)
      .format(Measure(count, MeasureUnit.MINUTE))

  /** The time left, which the system counts down: `3:25`, or `1:03:25` from an hour on. */
  private fun left(end: Instant): LayoutString {
    val left = DynamicInstant.platformTimeWithSecondsPrecision().durationUntil(DynamicInstant.withSecondsPrecision(end))
    val two = DynamicInt32.IntFormatter.Builder().setMinIntegerDigits(2).build()
    val colon = DynamicString.constant(":")
    val seconds = left.secondsPart.format(two)
    val short = left.minutesPart.format().concat(colon).concat(seconds)
    val long = left.toIntHours().format().concat(colon).concat(left.minutesPart.format(two)).concat(colon).concat(seconds)
    val total = (end.toEpochMilli() - System.currentTimeMillis()).coerceAtLeast(0) / 1000
    val hours = total >= 3600
    val constraint: StringLayoutConstraint = (if (hours) "88:88:88" else "88:88").asLayoutConstraint()
    val static = if (hours) {
      String.format(java.util.Locale.ROOT, "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60)
    } else {
      String.format(java.util.Locale.ROOT, "%d:%02d", total / 60, total % 60)
    }
    val running = if (hours) DynamicString.onCondition(left.toIntHours().gt(0)).use(long).elseUse(short) else short
    // The system can draw the finished text up to a minute late; the time must not count up until then.
    return LayoutString(
      static,
      DynamicString.onCondition(left.toIntSeconds().gt(0)).use(running).elseUse(DynamicString.constant("0:00")),
      constraint,
    )
  }

  /** The activity with the open request. The system that shows the tile starts it. */
  private fun open(entry: WearWidgetEntry): Clickable {
    val activity = ActionBuilders.AndroidActivity.Builder()
      .setPackageName(packageName)
      .setClassName(MainActivity::class.java.name)
    entry.openRequest()?.let { activity.addKeyToExtraMapping(WearOpen.EXTRA_REQUEST, ActionBuilders.stringExtra(it)) }
    activity.addKeyToExtraMapping(WearOpen.EXTRA_SECRET, ActionBuilders.stringExtra(WearOpen.secret(this)))
    return Clickable.Builder()
      .setId("open")
      .setOnClick(ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity.build()).build())
      .build()
  }

  /** The system keeps the resources of a version: another icon makes another one. */
  private fun version(entry: WearWidgetEntry?): String = "${entry?.icon ?: 0}"

  private fun <T> now(value: T): ListenableFuture<T> =
    CallbackToFutureAdapter.getFuture { completer ->
      completer.set(value)
      "widget $id"
    }

  private companion object {
    const val ICON = "icon"
  }
}
