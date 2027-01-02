import SwiftUI
import WidgetKit

/// The views of the app's widgets on a watch face and in the Smart Stack. The
/// extension runs on its own, without the app: it draws what the app stored.
struct WearWidgetMoment: TimelineEntry {
  let date: Date
  let content: WearWidgetContent
  /// The end of a running countdown.
  var end: Date?
}

struct WearWidgetProvider: TimelineProvider {
  let entry: WearWidgetEntry

  func placeholder(in context: Context) -> WearWidgetMoment {
    WearWidgetMoment(date: Date(), content: entry.placeholder)
  }

  func getSnapshot(in context: Context, completion: @escaping (WearWidgetMoment) -> Void) {
    completion(context.isPreview ? placeholder(in: context) : moments(at: Date())[0])
  }

  /// No later moment than those of the countdown: the app asks for a new
  /// timeline when it publishes.
  func getTimeline(in context: Context, completion: @escaping (Timeline<WearWidgetMoment>) -> Void) {
    completion(Timeline(entries: moments(at: Date()), policy: .never))
  }

  /// Now and, while a countdown runs, its end, at which the system draws the
  /// finished widget without the app.
  private func moments(at now: Date) -> [WearWidgetMoment] {
    let content = WearWidgetsStore(group: WearWidgetsTable.group).content(of: entry)
    let end = Date(timeIntervalSince1970: (content.endsAt ?? 0) / 1000)
    guard entry.template == .countdown, end > now else { return [WearWidgetMoment(date: now, content: content)] }
    return [
      WearWidgetMoment(date: now, content: content, end: end),
      WearWidgetMoment(date: end, content: content),
    ]
  }
}

/// The configuration of one widget. Its kind is the widget's id.
func wearWidgetConfiguration(_ entry: WearWidgetEntry) -> some WidgetConfiguration {
  StaticConfiguration(kind: entry.id, provider: WearWidgetProvider(entry: entry)) { moment in
    WearWidgetView(entry: entry, moment: moment)
      .privacySensitive(entry.sensitive)
      .containerBackground(.black, for: .widget)
      .widgetURL(entry.url)
  }
  .configurationDisplayName(entry.name)
  .description(entry.description)
  .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
}

struct WearWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: WearWidgetEntry
  let moment: WearWidgetMoment

  private var content: WearWidgetContent { moment.content }
  private var tint: Color {
    Color(
      red: Double(entry.tint >> 16 & 0xFF) / 255, green: Double(entry.tint >> 8 & 0xFF) / 255,
      blue: Double(entry.tint & 0xFF) / 255)
  }

  var body: some View {
    switch family {
    case .accessoryCircular: circular
    case .accessoryCorner: corner
    case .accessoryInline: inline
    default: rectangular
    }
  }

  /// The text of the widget; a running countdown is counted by the system.
  private var text: Text {
    if let end = moment.end { return Text(timerInterval: moment.date...end, countsDown: true) }
    return Text(content.text ?? content.done ?? "")
  }

  private var textAndUnit: Text {
    guard let unit = content.unit else { return text }
    return text + Text(" " + unit)
  }

  @ViewBuilder private var icon: some View {
    if let symbol = entry.symbol { Image(systemName: symbol) }
  }

  @ViewBuilder private var circular: some View {
    if entry.template == .progress {
      Gauge(value: content.progress ?? 0) {
        EmptyView()
      } currentValueLabel: {
        VStack(spacing: 0) {
          icon.font(.caption2).foregroundStyle(tint).accessibilityHidden(true)
          text.minimumScaleFactor(0.4).lineLimit(1)
        }
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .tint(tint)
      .accessibilityLabel(content.label)
      .accessibilityValue(text)
    } else {
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          icon.font(.caption2).foregroundStyle(tint).widgetAccentable().accessibilityHidden(true)
          text.font(.headline).monospacedDigit().minimumScaleFactor(0.4).lineLimit(1)
            .multilineTextAlignment(.center)
        }
        .padding(4)
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel(content.label)
      .accessibilityValue(text)
    }
  }

  @ViewBuilder private var corner: some View {
    if entry.template == .progress {
      // A progress view, which fills the bar; a gauge marks a place on it.
      cornerText.widgetLabel { ProgressView(value: content.progress ?? 0).tint(tint) }
    } else if entry.template == .countdown {
      cornerIcon.widgetLabel { text }
    } else {
      cornerText.widgetLabel(content.label)
    }
  }

  private var cornerText: some View {
    text.font(.title2).minimumScaleFactor(0.5).lineLimit(1).foregroundStyle(tint).widgetCurvesContent()
  }

  @ViewBuilder private var cornerIcon: some View {
    if entry.symbol == nil {
      Text(String(content.label.prefix(1))).font(.title3).foregroundStyle(tint)
    } else {
      icon.font(.title3).foregroundStyle(tint).accessibilityLabel(content.label)
    }
  }

  private var inline: some View {
    Label {
      textAndUnit
    } icon: {
      icon
    }
  }

  private var rectangular: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 4) {
        icon
        Text(content.label).lineLimit(1)
      }
      .font(.headline)
      .foregroundStyle(tint)
      .widgetAccentable()
      if entry.template == .progress {
        text.lineLimit(1)
        Gauge(value: content.progress ?? 0) { EmptyView() }
          .gaugeStyle(.accessoryLinearCapacity).tint(tint).accessibilityHidden(true)
      } else {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
          text.font(.title2).monospacedDigit().minimumScaleFactor(0.5).lineLimit(1)
          if let unit = content.unit { Text(unit).foregroundStyle(.secondary).lineLimit(1) }
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}
