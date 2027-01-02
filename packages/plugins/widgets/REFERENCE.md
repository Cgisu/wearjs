# Widgets reference

The details of `@wearjs/plugin-widgets`. The signatures are in the
[API reference](../../../docs/api/plugin-widgets.md).

## Behavior

- `wear sync` reads the declarations from the text of `widgets.ts` or
  `widgets.js` in the app folder and runs nothing, so a declaration holds data
  only: texts, numbers, `true`, `false`, lists, objects, and constants of the
  same file. Anything else stops the sync with the line and the column.
- An app has 1 to 8 widgets. An id has 1 to 32 letters and digits and starts
  with a lower-case letter. The native projects derive the widget's kind and
  its service classes from it, and a watch face keeps a widget by them.
- `publish` takes every value of `values`, with the type it was declared with.
  It fills the texts in, works out the progress (from 0 to 1) and sends the
  result, at most 1,000 characters as JSON.
- Until the app publishes, and after `clear`, a widget shows its declared values.
- A tap opens the app with an open request of the source `surface`, whose
  detail is `{ "widget": "<id>" }`. `open.params` is at most 4,096 bytes as JSON.

## Native handler contract

Each shell registers a `Widgets` handler. A call made while the capability
is off fails with the "disabled" message (`code` `DISABLED`) that names `capabilities.widgets`.

| Method    | Args                  | Result |
| --------- | --------------------- | ------ |
| `publish` | `{ "id", "content" }` | —      |
| `clear`   | `{ "id" }`            | —      |

The content is `{ "text", "label", "progress" }` for `progress`,
`{ "text", "label", "unit"? }` for `value` and
`{ "endsAt", "label", "done" }` for `countdown`, with `endsAt` in milliseconds
since 1970. The shell stores it in a file of its own,
`{ "format": 1, "widgets": { "<id>": … } }`, which the widgets read.

### watchOS

- The project gains the target `<name>Widgets`, a
  [WidgetKit](https://developer.apple.com/documentation/widgetkit) extension
  inside the watch app with the bundle id `<watch app's id>.widgets`, and the
  app group `group.<bundle id>` on both. The file is in the container of the group.
- Each widget has the families circular, corner, inline and rectangular.
- `publish` calls `WidgetCenter.reloadTimelines(ofKind:)` when the content changed.
- A countdown is counted by the system, and its timeline has a second entry
  for the end.
- `sensitive: true` marks the values as private (`privacySensitive`): the
  system can hide them while the watch is locked or dimmed.

### Wear OS

- Each widget is a complication data source,
  `wearjs.shell.widgets.<Id>Complication`, with the types `RANGED_VALUE`
  (`progress` only), `SHORT_TEXT` and `LONG_TEXT`. With `tile: true` it is also
  a tile, `wearjs.shell.widgets.<Id>Tile`. The file is in the app's private files.
- While the app is in front, changed widgets are redrawn once, when it
  leaves the front. In the background a widget is redrawn at once and then at
  most every five minutes, the rate the system
  [allows a complication](https://developer.android.com/training/wearables/complications/exposing-data)
  on average.
- A countdown is counted by the system, and the finished text is shown from
  the end on. A tile can show it up to a minute late, and holds `0:00` until
  then. A tile system with a schema version before 1.200, as on Wear OS 3,
  cannot count: there the tile shows whole minutes, rounded up.
- Forcing the app to stop cancels what a tap on a complication starts, until
  the complication is drawn again.
- A watch face shows about seven characters of a `SHORT_TEXT`.

## Opt-in

`"capabilities": { "widgets": true }` in `wear.config.json`, then `wear sync`.
Off a watch, `DevWidgets` keeps what was published in `contents` and
hands the widgets to the page of `wear dev`.

## Failure table

`WIDGETS_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-widgets/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(WIDGETS_FAILURES, id)`.
