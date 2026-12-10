/**
 * Render-tree payloads that the shell decoders are tested with. The Wear OS
 * parser tests (RenderTreeParseTest, wearos-kotlin-tests.ts) and the watchOS
 * decoder tests (RenderTreeDecodeTests, watchos-swift-tests.ts) embed the same
 * text from here, so a case added here reaches every shell. Each payload is
 * written without leading indentation; the generators indent it to fit.
 * Every payload carries renderId and depth, which the decoders require,
 * except the cases named "without...", which must not decode, and the
 * payloads that test another schema version or text that is not a payload.
 * `rowPlans` is not a payload: it is the table of the row layout rule
 * (`rowPlan` in each renderer), the natural widths of a row's children and
 * where each child goes, or null for a row drawn top to bottom. The cases
 * named after a watch hold the widths of the guide's layout screens there:
 * text widths from the platform's fonts at its type sizes (SF Compact at the
 * 46 mm and 42 mm default sizes, Roboto at the Wear Material sizes), rounded
 * to half units, and the row widths of the screens (a 192 pt list row on the
 * 46 mm watch, 168 pt inside a card; a 207 dp and a 172 dp list row on 227 dp
 * and 192 dp round screens, 183 dp and 148 dp inside a card).
 * `pickerColumns` is not a payload either: it is the table of a picker's
 * values (`PickerColumn` in each shell, `pickerColumn` of the preview): for a
 * picker node, how many values it has, the text shown and the action value
 * at an index, the index of a payload value (null when the value is not
 * found), and the value a choice sends from a resting index, or null when it
 * is the payload's own.
 * `inputTexts` is not a payload either: it is the table of the text an input
 * node sends (`inputText` in each shell, in the preview and in @wearjs/ui):
 * each line break becomes a space, and the text is cut to `maxLength` UTF-16
 * code units (null: no limit), never inside a character of two units.
 * `paragraphAligns` is not a payload either: it is the table of how the lines
 * of a text align (`ownDirection` and `lineAlign` in each shell): the
 * direction of a text's own words, from its first strong character (null
 * without one), and the side its lines align to for its `align` token
 * (`start`, `center` or `end`), the layout direction and the number of lines
 * it lays out to. Start and end follow the layout direction, except for a
 * paragraph, three lines or more, whose words read the other way: it aligns
 * to the start of its own language, as Apple's right-to-left guidance asks
 * (developer.apple.com/design/human-interface-guidelines/right-to-left). The
 * letters are JSON escapes, so the table reads left to right in any editor.
 * `scrollPositions` is not a payload either: it is the table of the scroll
 * positions a snapshot file keeps beside the snapshot (`scroll`, read by
 * `WearSnapshot` in each shell and tested by WearSnapshotTests and
 * WearSnapshotTest). A watchOS entry is a row and a Wear OS entry an
 * [index, offset] pair, so each case gives the field as each shell writes it
 * (`watchos`, `wearos`) and one outcome for both: `known` holds, per level,
 * whether the entry is restored as written (false: unknown), or is null when
 * the field gives no positions at all. A bad entry is unknown on its own and
 * leaves the other levels as they are.
 * `motionGates` is not a payload either: it is the table of when a renderer
 * draws a change with motion (`WearAnimationGate` in each shell): whether a payload
 * moves, from the depth of the payload drawn before it (null: none), its own
 * depth and whether it follows an action carrying a control's value
 * (`echo`); and whether a frame moves, from that, the dimmed state of the
 * frame and of the frame before, and the system's reduced motion.
 */
/**
 * U+1F3C3 as a JSON escape: one character, two UTF-16 units. A key of 32 of
 * them has the longest length the schema allows, 64, as JavaScript counts it.
 */
const RUNNER = '\\ud83c\\udfc3'

export const RENDER_TREE_CASES = {
  everyNodeType: `{
  "version": 1,
  "canGoBack": true,
  "renderId": 1,
  "depth": 0,
  "screen": {
    "title": "Home",
    "body": [
      {"type": "text", "value": "hi", "color": "muted"},
      {"type": "metric", "label": "HR", "value": "72", "unit": "bpm", "color": "accent"},
      {"type": "list", "items": [{"id": "a", "label": "A", "icon": "home"}], "onSelect": "h1"},
      {"type": "button", "label": "Go", "onTap": "h2", "role": "primary", "icon": "play", "primaryAction": true},
      {"type": "progressRing", "value": 0.5, "label": "g", "color": "positive"},
      {"type": "toggle", "label": "Alerts", "value": true, "onChange": "h3"},
      {"type": "sectionHeader", "label": "Section"},
      {"type": "divider"},
      {"type": "spacer"},
      {"type": "icon", "name": "heart", "color": "critical", "size": "large"},
      {"type": "image", "src": "assets/route.png", "alt": "Route", "height": 80, "fit": "cover", "radius": 12},
      {"type": "slider", "value": 0.4, "min": 0, "max": 1, "step": 0.1, "label": "Volume", "color": "accent", "onChange": "h4"},
      {"type": "stepper", "value": 3, "min": 0, "max": 10, "step": 1, "label": "Sets", "unit": "reps", "onChange": "h5"},
      {"type": "chip", "label": "Run", "selected": true, "icon": "heart", "onTap": "h6"},
      {"type": "input", "label": "Note", "placeholder": "Add a note", "maxLength": 80, "value": "Easy pace", "onChange": "h7"}
    ]
  }
}`,
  controlDefaults: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "slider", "value": 0.5, "onChange": "h1"},
    {"type": "stepper", "value": 5, "onChange": "h2"},
    {"type": "stepper", "value": 5, "max": 9, "onChange": "h3"},
    {"type": "chip", "label": "A", "onTap": "h4"},
    {"type": "card", "body": [{"type": "chip", "label": "B", "selected": false, "onTap": "h5"}]},
    {"type": "input", "value": "", "onChange": "h6"}
  ]}
}`,
  primaryActionInCard: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "button", "label": "Plain", "onTap": "h1"},
    {"type": "card", "body": [{"type": "button", "label": "Go", "onTap": "h2", "primaryAction": true}]}
  ]}
}`,
  noPrimaryAction: `{"version": 1, "canGoBack": false, "renderId": 1, "depth": 0, "screen": {"body": [
  {"type": "button", "label": "Plain", "onTap": "h1"}]}}`,
  iconDefaults: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "icon", "name": "heart"},
    {"type": "icon", "name": "somethingNew", "size": "small"},
    {"type": "button", "label": "Go", "onTap": "h1"},
    {"type": "list", "items": [{"id": "a", "label": "A", "detail": "d"}]},
    {"type": "card", "body": [{"type": "icon", "name": "bell", "color": "accent"}]}
  ]}
}`,
  imageDefaults: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "image", "src": "assets/a.jpg"},
    {"type": "image", "src": "../outside.png", "height": 40},
    {"type": "card", "body": [{"type": "image", "src": "assets/b.png", "alt": ""}]}
  ]}
}`,
  nestedCard: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "card", "body": [
      {"type": "metric", "label": "HR", "value": "72"},
      {"type": "toggle", "label": "A", "value": false, "onChange": "h1"}
    ]}
  ]}
}`,
  themeOverrides: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "theme": {"accent": "#ff8c42", "critical": "#f0645a"},
  "screen": {"body": []}
}`,
  unknownNodeType: `{
  "version": 2,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [{"type": "somethingNew"}]}
}`,
  keyedNodes: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"title": "Keys", "body": [
    {"type": "text", "value": "keyed", "key": "start"},
    {"type": "text", "value": "unkeyed"},
    {"type": "text", "value": "duplicate", "key": "start"},
    {"type": "text", "value": "empty", "key": ""},
    {"type": "text", "value": "too long", "key": "${'a'.repeat(65)}"},
    {"type": "text", "value": "wrong type", "key": 7},
    {"type": "list", "key": "runs", "items": [
      {"id": "x", "label": "X"},
      {"id": "y", "label": "Y"},
      {"id": "x", "label": "X again"}
    ], "onSelect": "h1"},
    {"type": "card", "key": "settings", "body": [
      {"type": "toggle", "key": "volume", "label": "Volume", "value": true, "onChange": "k:settings/volume#onChange"},
      {"type": "divider"}
    ]},
    {"type": "spacer", "key": "${'b'.repeat(64)}"},
    {"type": "spacer", "key": "${RUNNER.repeat(32)}"},
    {"type": "text", "value": "66 UTF-16 units", "key": "${RUNNER.repeat(33)}"}
  ]}
}`,
  dimmedNodes: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "text", "value": "5:12", "dimmed": "placeholder"},
    {"type": "metric", "label": "HR", "value": "72", "unit": "bpm", "dimmed": "placeholder"},
    {"type": "button", "label": "Stop", "onTap": "h1", "dimmed": "hide"},
    {"type": "button", "label": "Go", "onTap": "h2", "dimmed": "placeholder"},
    {"type": "text", "value": "kept", "dimmed": "keep"},
    {"type": "text", "value": "number", "dimmed": 1},
    {"type": "list", "key": "runs", "dimmed": "hide", "items": [{"id": "x", "label": "X"}], "onSelect": "h3"},
    {"type": "card", "body": [{"type": "text", "value": "inner", "dimmed": "hide"}]},
    {"type": "chip", "label": "A", "onTap": "h4", "dimmed": "hide"},
    {"type": "future", "dimmed": "hide"},
    {"type": "row", "body": [
      {"type": "text", "value": "in row", "dimmed": "hide"},
      {"type": "list", "items": [{"id": "y", "label": "Y"}], "onSelect": "h5", "dimmed": "hide"}
    ]}
  ]}
}`,
  animatedNodes: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "metric", "key": "laps", "label": "Laps", "value": "3", "animate": "value"},
    {"type": "text", "key": "status", "value": "Running", "animate": "value", "dimmed": "placeholder"},
    {"type": "metric", "label": "Pace", "value": "5:12", "animate": "value"},
    {"type": "text", "key": "other", "value": "x", "animate": "presence"},
    {"type": "text", "key": "number", "value": "y", "animate": 1},
    {"type": "progressRing", "key": "ring", "value": 0.5, "animate": "value"},
    {"type": "card", "key": "stats", "body": [
      {"type": "metric", "key": "distance", "label": "km", "value": "4.2", "animate": "value"},
      {"type": "row", "body": [{"type": "text", "key": "inner", "value": "z", "animate": "value"}]}
    ]},
    {"type": "card", "body": [{"type": "text", "key": "unkeyedCard", "value": "w", "animate": "value"}]},
    {"type": "text", "key": "laps", "value": "repeated key", "animate": "value"}
  ]}
}`,
  stackNodes: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "stack", "key": "group", "gap": "small", "align": "start", "body": [
      {"type": "text", "value": "Title", "role": "title"},
      {"type": "chip", "label": "A", "onTap": "h1"},
      {"type": "chip", "key": "b", "label": "B", "onTap": "h2"},
      {"type": "button", "label": "Go", "onTap": "h3", "primaryAction": true},
      {"type": "card", "body": []},
      {"type": "stack", "body": []},
      {"type": "list", "items": []}
    ]},
    {"type": "stack", "body": [{"type": "text", "value": "plain"}]}
  ]}
}`,
  rowNodes: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"body": [
    {"type": "row", "key": "controls", "gap": "large", "align": "top", "arrange": "start", "body": [
      {"type": "button", "key": "pause", "label": "Pause", "icon": "pause", "iconOnly": true, "onTap": "k:controls/pause#onTap"},
      {"type": "spacer"},
      {"type": "button", "key": "end", "label": "End", "icon": "stop", "role": "destructive", "iconOnly": true, "primaryAction": true, "onTap": "k:controls/end#onTap"}
    ]},
    {"type": "row", "body": [
      {"type": "metric", "label": "Pace", "value": "5:26"},
      {"type": "toggle", "label": "T", "value": true, "onChange": "h1"},
      {"type": "image", "src": "assets/a.png"}
    ]},
    {"type": "row", "body": [
      {"type": "text", "value": "a"},
      {"type": "spacer"},
      {"type": "text", "value": "b"},
      {"type": "text", "value": "c"},
      {"type": "text", "value": "d"},
      {"type": "spacer"},
      {"type": "text", "value": "e"}
    ]},
    {"type": "row", "body": [
      {"type": "button", "label": "A", "icon": "play", "iconOnly": true, "onTap": "h2"},
      {"type": "button", "label": "B", "icon": "pause", "onTap": "h3"},
      {"type": "button", "label": "C", "icon": "stop", "iconOnly": true, "onTap": "h4"}
    ]},
    {"type": "row", "body": [
      {"type": "stack", "body": [
        {"type": "text", "value": "a"},
        {"type": "button", "label": "B", "onTap": "h5"},
        {"type": "image", "src": "assets/b.png", "height": 24}
      ]},
      {"type": "image", "src": "assets/c.png", "height": 32}
    ]}
  ]}
}`,
  layoutScreens: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"title": "Layout", "body": [
    {"type": "row", "body": [
      {"type": "metric", "label": "Pace", "value": "5:26", "unit": "/km", "color": "accent"},
      {"type": "metric", "label": "Heart", "value": "148", "unit": "bpm", "color": "critical"}
    ]},
    {"type": "progressRing", "value": 0.4, "label": "12:30", "color": "accent"},
    {"type": "row", "key": "controls", "body": [
      {"type": "button", "key": "pause", "label": "Pause", "icon": "pause", "iconOnly": true, "onTap": "k:controls/pause#onTap"},
      {"type": "button", "key": "end", "label": "End", "icon": "stop", "iconOnly": true, "role": "destructive", "onTap": "k:controls/end#onTap"}
    ]},
    {"type": "stack", "gap": "small", "body": [
      {"type": "text", "value": "Night Drive", "role": "title"},
      {"type": "text", "value": "The Lanterns", "role": "caption", "color": "muted"}
    ]},
    {"type": "row", "key": "transport", "body": [
      {"type": "button", "key": "prev", "label": "Previous", "icon": "chevron-left", "iconOnly": true, "onTap": "k:transport/prev#onTap"},
      {"type": "button", "key": "play", "label": "Play", "icon": "play", "iconOnly": true, "role": "primary", "primaryAction": true, "onTap": "k:transport/play#onTap"},
      {"type": "button", "key": "next", "label": "Next", "icon": "chevron-right", "iconOnly": true, "onTap": "k:transport/next#onTap"}
    ]},
    {"type": "row", "arrange": "start", "body": [
      {"type": "text", "value": "Distance", "color": "muted"},
      {"type": "spacer"},
      {"type": "text", "value": "5.2 km"}
    ]},
    {"type": "row", "arrange": "start", "gap": "large", "body": [
      {"type": "progressRing", "value": 0.65, "color": "positive"},
      {"type": "stack", "align": "start", "gap": "none", "body": [
        {"type": "text", "value": "Move", "role": "caption", "color": "muted"},
        {"type": "text", "value": "420 / 650", "role": "title"},
        {"type": "text", "value": "kcal", "role": "caption", "color": "muted"}
      ]}
    ]},
    {"type": "card", "body": [
      {"type": "row", "arrange": "start", "gap": "small", "body": [
        {"type": "icon", "name": "timer", "size": "small", "color": "accent"},
        {"type": "text", "value": "Interval 3 of 8"},
        {"type": "spacer"},
        {"type": "text", "value": "1:30", "color": "muted"}
      ]},
      {"type": "progressRing", "value": 0.4}
    ]}
  ]}
}`,
  rowPlans: `[
  {"name": "equal: the widest child fits one share", "width": 100, "gap": 4, "arrange": "equal", "children": [{"width": 30}, {"width": 48}], "slots": [[0, 48], [52, 48]]},
  {"name": "equal: the widest child one unit too wide", "width": 100, "gap": 4, "arrange": "equal", "children": [{"width": 30}, {"width": 49}], "slots": null},
  {"name": "equal: three shares", "width": 100, "gap": 2, "arrange": "equal", "children": [{"width": 10}, {"width": 32}, {"width": 5}], "slots": [[0, 32], [34, 32], [68, 32]]},
  {"name": "equal: a spacer takes a share", "width": 104, "gap": 4, "arrange": "equal", "children": [{"width": 20}, {"spacer": true}, {"width": 20}], "slots": [[0, 32], [36, 32], [72, 32]]},
  {"name": "equal: no gap", "width": 90, "gap": 0, "arrange": "equal", "children": [{"width": 30}, {"width": 30}, {"width": 30}], "slots": [[0, 30], [30, 30], [60, 30]]},
  {"name": "an unknown arrangement is equal", "width": 100, "gap": 4, "arrange": "diagonal", "children": [{"width": 30}, {"width": 48}], "slots": [[0, 48], [52, 48]]},
  {"name": "start", "width": 100, "gap": 4, "arrange": "start", "children": [{"width": 30}, {"width": 20}], "slots": [[0, 30], [34, 20]]},
  {"name": "center", "width": 100, "gap": 4, "arrange": "center", "children": [{"width": 30}, {"width": 20}], "slots": [[23, 30], [57, 20]]},
  {"name": "end", "width": 100, "gap": 4, "arrange": "end", "children": [{"width": 30}, {"width": 20}], "slots": [[46, 30], [80, 20]]},
  {"name": "start: a spacer takes the free width and adds no gap of its own", "width": 100, "gap": 4, "arrange": "start", "children": [{"width": 20}, {"spacer": true}, {"width": 30}], "slots": [[0, 20], [20, 46], [70, 30]]},
  {"name": "end: a spacer takes the free width", "width": 100, "gap": 4, "arrange": "end", "children": [{"width": 20}, {"spacer": true}, {"width": 30}], "slots": [[0, 20], [20, 46], [70, 30]]},
  {"name": "start: spacers share the free width", "width": 100, "gap": 0, "arrange": "start", "children": [{"spacer": true}, {"width": 20}, {"spacer": true}], "slots": [[0, 40], [40, 20], [60, 40]]},
  {"name": "start: the children and gaps fill the width", "width": 100, "gap": 4, "arrange": "start", "children": [{"width": 50}, {"width": 46}], "slots": [[0, 50], [54, 46]]},
  {"name": "start: one unit too wide", "width": 100, "gap": 4, "arrange": "start", "children": [{"width": 50}, {"width": 47}], "slots": null},
  {"name": "start: half a unit too wide still fits", "width": 100, "gap": 4, "arrange": "start", "children": [{"width": 50}, {"width": 46.5}], "slots": [[0, 50], [54, 46.5]]},
  {"name": "equal: half a unit too wide still fits", "width": 100, "gap": 4, "arrange": "equal", "children": [{"width": 48.5}, {"width": 30}], "slots": [[0, 48], [52, 48]]},
  {"name": "equal: no room for the gaps", "width": 4, "gap": 8, "arrange": "equal", "children": [{"spacer": true}, {"spacer": true}], "slots": null},
  {"name": "center: half a unit too wide sits at the start", "width": 100, "gap": 4, "arrange": "center", "children": [{"width": 50}, {"width": 46.5}], "slots": [[0, 50], [54, 46.5]]},
  {"name": "start: a spacer takes no width in a row that fits by half a unit", "width": 100, "gap": 4, "arrange": "start", "children": [{"width": 46}, {"spacer": true}, {"width": 50.5}], "slots": [[0, 46], [46, 0], [50, 50.5]]},
  {"name": "watchOS 46 mm: two metrics at title2 fit the 192 pt row", "width": 192, "gap": 8, "arrange": "equal", "children": [{"width": 89}, {"width": 82}], "slots": [[0, 92], [100, 92]]},
  {"name": "watchOS 46 mm: two metrics at title (38 pt) do not fit the 192 pt row", "width": 192, "gap": 8, "arrange": "equal", "children": [{"width": 104.5}, {"width": 94.5}], "slots": null},
  {"name": "watchOS 42 mm: two metrics at title2 (28 pt) do not fit a 171 pt row", "width": 171, "gap": 8, "arrange": "equal", "children": [{"width": 83}, {"width": 77}], "slots": null},
  {"name": "watchOS 46 mm: icon, text, spacer and time fit the 168 pt inside of a card", "width": 168, "gap": 4, "arrange": "start", "children": [{"width": 18}, {"width": 106}, {"spacer": true}, {"width": 33}], "slots": [[0, 18], [22, 106], [128, 3], [135, 33]]},
  {"name": "Wear OS 227 dp round: two metrics at displaySmall fit the 207 dp row", "width": 207, "gap": 8, "arrange": "equal", "children": [{"width": 79.5}, {"width": 73}], "slots": [[0, 99.5], [107.5, 99.5]]},
  {"name": "Wear OS 192 dp round: two metrics at displaySmall fit the 172 dp row", "width": 172, "gap": 8, "arrange": "equal", "children": [{"width": 79.5}, {"width": 73}], "slots": [[0, 82], [90, 82]]},
  {"name": "Wear OS 192 dp round: two metrics at displayMedium do not fit the 172 dp row", "width": 172, "gap": 8, "arrange": "equal", "children": [{"width": 91}, {"width": 83}], "slots": null},
  {"name": "Wear OS 192 dp round: three 48 dp round buttons fit the 172 dp row", "width": 172, "gap": 8, "arrange": "equal", "children": [{"width": 48}, {"width": 48}, {"width": 48}], "slots": [[0, 52], [60, 52], [120, 52]]},
  {"name": "Wear OS 192 dp round: a summary line fits the 172 dp row", "width": 172, "gap": 8, "arrange": "start", "children": [{"width": 36.5}, {"spacer": true}, {"width": 65}], "slots": [[0, 36.5], [36.5, 62.5], [107, 65]]},
  {"name": "Wear OS 192 dp round: the ring and its figures fit the 172 dp row", "width": 172, "gap": 12, "arrange": "start", "children": [{"width": 74}, {"width": 70.5}], "slots": [[0, 74], [86, 70.5]]},
  {"name": "Wear OS 227 dp round: the interval line fits the 183 dp inside of a card", "width": 183, "gap": 4, "arrange": "start", "children": [{"width": 16}, {"width": 100}, {"spacer": true}, {"width": 31.5}], "slots": [[0, 16], [20, 100], [120, 27.5], [151.5, 31.5]]},
  {"name": "Wear OS 192 dp round: the interval line does not fit the 148 dp inside of a card", "width": 148, "gap": 4, "arrange": "start", "children": [{"width": 16}, {"width": 100}, {"spacer": true}, {"width": 31.5}], "slots": null},
  {"name": "an empty row", "width": 100, "gap": 8, "arrange": "equal", "children": [], "slots": []},
  {"name": "a row of one spacer", "width": 100, "gap": 8, "arrange": "start", "children": [{"spacer": true}], "slots": [[0, 100]]}
]`,
  pickerForms: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"title": "Pickers", "body": [
    {"type": "picker", "key": "sport", "label": "Sport", "options": [
      {"id": "run", "label": "Run"},
      {"id": "swim", "label": "Swim"},
      {"id": "row", "label": "Row"}
    ], "value": "swim", "onChange": "k:sport#onChange"},
    {"type": "picker", "key": "minutes", "label": "Minutes", "min": 0, "max": 59, "minDigits": 2, "unit": "min", "wrap": true, "value": "5", "onChange": "k:minutes#onChange"},
    {"type": "picker", "label": "Weight", "min": 40, "max": 120.5, "step": 0.5, "value": "72.5", "onChange": "h1"},
    {"type": "picker", "label": "Lap", "options": [{"id": "a", "label": "A"}], "value": "gone", "onChange": "h2"},
    {"type": "card", "key": "level", "body": [
      {"type": "picker", "key": "value", "label": "Level", "min": 1, "max": 1, "value": "1", "onChange": "k:level/value#onChange"}
    ]},
    {"type": "row", "body": [
      {"type": "picker", "label": "In a row", "min": 0, "max": 9, "value": "0", "onChange": "h3"}
    ]}
  ]}
}`,
  pickerGroups: `{
  "version": 1,
  "canGoBack": false,
  "renderId": 1,
  "depth": 0,
  "screen": {"title": "Timer", "body": [
    {"type": "pickerGroup", "key": "time", "label": "Duration", "separator": ":", "body": [
      {"type": "picker", "key": "h", "label": "Hours", "min": 0, "max": 23, "value": "1", "onChange": "k:time/h#onChange"},
      {"type": "picker", "key": "m", "label": "Minutes", "min": 0, "max": 59, "minDigits": 2, "wrap": true, "value": "30", "onChange": "k:time/m#onChange"},
      {"type": "picker", "key": "s", "label": "Seconds", "min": 0, "max": 59, "minDigits": 2, "wrap": true, "value": "0", "onChange": "k:time/s#onChange"}
    ]},
    {"type": "pickerGroup", "label": "Pace", "body": [
      {"type": "text", "value": "min"},
      {"type": "picker", "label": "Minutes", "min": 2, "max": 12, "value": "5", "onChange": "h1"},
      {"type": "picker", "label": "Seconds", "min": 0, "max": 59, "value": "0", "onChange": "h2"},
      {"type": "picker", "label": "Tenths", "min": 0, "max": 9, "value": "0", "onChange": "h3"},
      {"type": "picker", "label": "Extra", "min": 0, "max": 9, "value": "0", "onChange": "h4"}
    ]},
    {"type": "pickerGroup", "label": "Empty", "body": []}
  ]}
}`,
  pickerColumns: `[
  {"name": "options: labels are shown and ids are sent", "picker": {"type": "picker", "label": "Sport", "options": [{"id": "run", "label": "Run"}, {"id": "swim", "label": "Swim"}, {"id": "row", "label": "Row"}], "value": "swim", "onChange": "h1"}, "count": 3, "texts": [[0, "Run"], [2, "Row"]], "values": [[1, "swim"]], "indexOf": [["swim", 1], ["walk", null], ["", null]], "sends": [[1, "swim", null], [2, "swim", "row"], [0, "walk", "run"]]},
  {"name": "options: none", "picker": {"type": "picker", "label": "Empty", "options": [], "value": "a", "onChange": "h1"}, "count": 0, "texts": [], "values": [], "indexOf": [["a", null]], "sends": []},
  {"name": "range: padded to two digits, with the unit after the value", "picker": {"type": "picker", "label": "Minutes", "min": 0, "max": 59, "minDigits": 2, "unit": "min", "value": "5", "onChange": "h1"}, "count": 60, "texts": [[0, "00 min"], [5, "05 min"], [59, "59 min"]], "values": [[5, "5"], [59, "59"]], "indexOf": [["5", 5], ["59", 59], ["60", 59], ["-1", 0], ["4.6", 5], ["05", null], ["five", null], ["1e1", null]], "sends": [[5, "5", null], [6, "5", "6"], [0, "05", "0"]]},
  {"name": "range: a step of 0.5 sends plain decimals", "picker": {"type": "picker", "label": "Weight", "min": 40, "max": 120.5, "step": 0.5, "value": "72.5", "onChange": "h1"}, "count": 162, "texts": [[0, "40"], [65, "72.5"], [161, "120.5"]], "values": [[1, "40.5"], [65, "72.5"]], "indexOf": [["72.5", 65], ["72.4", 65], ["72.74", 65]], "sends": [[65, "72.5", null], [66, "72.5", "73"]]},
  {"name": "range: a step that does not divide the range ends below max", "picker": {"type": "picker", "label": "Sets", "min": 0, "max": 10, "step": 3, "value": "9", "onChange": "h1"}, "count": 4, "texts": [[3, "9"]], "values": [[2, "6"]], "indexOf": [["10", 3], ["9", 3]], "sends": [[3, "9", null]]},
  {"name": "range: the padding keeps the sign and the decimals", "picker": {"type": "picker", "label": "Offset", "min": -5, "max": 5, "step": 0.5, "minDigits": 2, "value": "0", "onChange": "h1"}, "count": 21, "texts": [[0, "-05"], [9, "-00.5"], [10, "00"], [11, "00.5"], [20, "05"]], "values": [[9, "-0.5"], [10, "0"]], "indexOf": [["0", 10], ["-0.5", 9]], "sends": [[9, "0", "-0.5"]]},
  {"name": "range: four digits", "picker": {"type": "picker", "label": "Year part", "min": 0, "max": 2000, "step": 250, "minDigits": 4, "value": "250", "onChange": "h1"}, "count": 9, "texts": [[1, "0250"], [8, "2000"]], "values": [[1, "250"]], "indexOf": [["250", 1]], "sends": []},
  {"name": "range: one value", "picker": {"type": "picker", "label": "Level", "min": 1, "max": 1, "value": "1", "onChange": "h1"}, "count": 1, "texts": [[0, "1"]], "values": [[0, "1"]], "indexOf": [["1", 0], ["2", 0]], "sends": [[0, "1", null]]},
  {"name": "range: max below min has the one value min", "picker": {"type": "picker", "label": "Broken", "min": 5, "max": 1, "value": "5", "onChange": "h1"}, "count": 1, "texts": [[0, "5"]], "values": [[0, "5"]], "indexOf": [["5", 0]], "sends": []},
  {"name": "range: at most 1000 values are drawn", "picker": {"type": "picker", "label": "Steps", "min": 0, "max": 5000, "value": "0", "onChange": "h1"}, "count": 1000, "texts": [[999, "999"]], "values": [[999, "999"]], "indexOf": [["4000", 999]], "sends": []}
]`,
  inputTexts: `[
  {"name": "a line under no limit is sent as it is", "text": "Easy pace", "maxLength": null, "sends": "Easy pace"},
  {"name": "an empty text is sent as the empty text", "text": "", "maxLength": 5, "sends": ""},
  {"name": "CR LF, LF and CR each become one space", "text": "one\\r\\ntwo\\nthree\\rfour", "maxLength": null, "sends": "one two three four"},
  {"name": "the line and paragraph separators become spaces", "text": "a\\u2028b\\u2029c", "maxLength": null, "sends": "a b c"},
  {"name": "a text longer than maxLength is cut to it", "text": "Morning run", "maxLength": 7, "sends": "Morning"},
  {"name": "a text as long as maxLength is kept", "text": "Morning", "maxLength": 7, "sends": "Morning"},
  {"name": "line breaks are replaced before the cut", "text": "a\\r\\nbc", "maxLength": 3, "sends": "a b"},
  {"name": "a cut inside a character of two units leaves the character out", "text": "ab${RUNNER}", "maxLength": 3, "sends": "ab"},
  {"name": "a character of two units that fits is kept", "text": "ab${RUNNER}", "maxLength": 4, "sends": "ab${RUNNER}"},
  {"name": "a right-to-left text is cut by its units", "text": "\\u05e9\\u05dc\\u05d5\\u05dd \\u05e2\\u05d5\\u05dc\\u05dd", "maxLength": 4, "sends": "\\u05e9\\u05dc\\u05d5\\u05dd"}
]`,
  paragraphAligns: `[
  {"name": "English in a left-to-right layout: by the layout at any length", "text": "Five laps of the park", "direction": "ltr", "align": "start", "layout": "ltr", "lines": 3, "side": "left"},
  {"name": "English at the end of a left-to-right layout", "text": "Five laps of the park", "direction": "ltr", "align": "end", "layout": "ltr", "lines": 4, "side": "right"},
  {"name": "English in a right-to-left layout, one line: by the layout", "text": "Morning run", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 1, "side": "right"},
  {"name": "English in a right-to-left layout, two lines: by the layout", "text": "Morning run in the park", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 2, "side": "right"},
  {"name": "English in a right-to-left layout, three lines: by its own language", "text": "Five laps of the park before work", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 3, "side": "left"},
  {"name": "English at the end of a right-to-left layout, three lines: by its own language", "text": "Five laps of the park before work", "direction": "ltr", "align": "end", "layout": "rtl", "lines": 3, "side": "left"},
  {"name": "a centred English paragraph in a right-to-left layout stays centred", "text": "Five laps of the park before work", "direction": "ltr", "align": "center", "layout": "rtl", "lines": 5, "side": "center"},
  {"name": "Hebrew in a left-to-right layout, two lines: by the layout", "text": "\\u05de\\u05e8\\u05d7\\u05e7 \\u05e8\\u05d9\\u05e6\\u05d4", "direction": "rtl", "align": "start", "layout": "ltr", "lines": 2, "side": "left"},
  {"name": "Hebrew in a left-to-right layout, three lines: by its own language", "text": "\\u05de\\u05e8\\u05d7\\u05e7 \\u05e8\\u05d9\\u05e6\\u05d4", "direction": "rtl", "align": "start", "layout": "ltr", "lines": 3, "side": "right"},
  {"name": "Arabic at the end of a left-to-right layout, three lines: by its own language", "text": "\\u0627\\u0644\\u0645\\u0633\\u0627\\u0641\\u0629", "direction": "rtl", "align": "end", "layout": "ltr", "lines": 3, "side": "right"},
  {"name": "Hebrew in a right-to-left layout: by the layout at any length", "text": "\\u05de\\u05e8\\u05d7\\u05e7", "direction": "rtl", "align": "end", "layout": "rtl", "lines": 4, "side": "left"},
  {"name": "digits first, then Latin letters: left to right", "text": "5.2 km", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 1, "side": "right"},
  {"name": "digits first, then Hebrew letters: right to left", "text": "5.2 \\u05e7\\u05de", "direction": "rtl", "align": "start", "layout": "ltr", "lines": 3, "side": "right"},
  {"name": "punctuation first, then a Hebrew letter: right to left", "text": "(\\u05e9) 3", "direction": "rtl", "align": "start", "layout": "ltr", "lines": 3, "side": "right"},
  {"name": "no strong character: by the layout at any length", "text": "12:30 - 4", "direction": null, "align": "start", "layout": "rtl", "lines": 3, "side": "right"},
  {"name": "Arabic-Indic digits are no strong character", "text": "\\u0661\\u0662\\u0663", "direction": null, "align": "start", "layout": "ltr", "lines": 3, "side": "left"},
  {"name": "an empty text", "text": "", "direction": null, "align": "end", "layout": "ltr", "lines": 0, "side": "right"},
  {"name": "a right-to-left mark before Latin letters: right to left", "text": "\\u200fabc", "direction": "rtl", "align": "start", "layout": "ltr", "lines": 3, "side": "right"},
  {"name": "a left-to-right mark before Hebrew letters: left to right", "text": "\\u200e\\u05e9\\u05dc\\u05d5\\u05dd", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 3, "side": "left"},
  {"name": "a combining mark before a Latin letter: left to right", "text": "\\u0301a", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 3, "side": "left"},
  {"name": "a right-to-left letter outside the basic plane (Phoenician)", "text": "\\ud802\\udd00", "direction": "rtl", "align": "start", "layout": "ltr", "lines": 3, "side": "right"},
  {"name": "a Latin letter of the presentation forms block: left to right", "text": "\\ufb01", "direction": "ltr", "align": "start", "layout": "rtl", "lines": 3, "side": "left"}
]`,
  scrollPositions: `[
  {"name": "every entry readable", "watchos": [4, null, 1], "wearos": [[4, 12], null, [1, -3]], "known": [true, false, true]},
  {"name": "one bad entry among good ones", "watchos": [2, "x", 3], "wearos": [[2, 5], "x", [3, 0]], "known": [true, false, true]},
  {"name": "a negative row", "watchos": [2, -3, null, 5], "wearos": [[2, 0], [-3, 0], null, [5, 0]], "known": [true, false, false, true]},
  {"name": "a fraction", "watchos": [1.5, 2], "wearos": [[1.5, 0], [2, 0]], "known": [false, true]},
  {"name": "entries of other shapes", "watchos": [true, {}, "1", [1], [1, 0], 4], "wearos": [true, {}, "1", [1], [1, 0, 0], [4, 1]], "known": [false, false, false, false, false, true]},
  {"name": "only bad entries", "watchos": ["a", false], "wearos": ["a", false], "known": [false, false]},
  {"name": "no levels", "watchos": [], "wearos": [], "known": []},
  {"name": "a text instead of a list", "watchos": "x", "wearos": "x", "known": null},
  {"name": "a number instead of a list", "watchos": 7, "wearos": 7, "known": null},
  {"name": "an object instead of a list", "watchos": {}, "wearos": {}, "known": null}
]`,
  motionGates: `[
  {"name": "a change of the screen drawn before moves", "previousDepth": 0, "depth": 0, "echo": false, "dimmed": false, "wasDimmed": false, "reduceMotion": false, "payloadMoves": true, "moves": true},
  {"name": "a change on a pushed screen moves", "previousDepth": 2, "depth": 2, "echo": false, "dimmed": false, "wasDimmed": false, "reduceMotion": false, "payloadMoves": true, "moves": true},
  {"name": "the first render draws at once", "previousDepth": null, "depth": 0, "echo": false, "dimmed": false, "wasDimmed": false, "reduceMotion": false, "payloadMoves": false, "moves": false},
  {"name": "a push draws at once", "previousDepth": 0, "depth": 1, "echo": false, "dimmed": false, "wasDimmed": false, "reduceMotion": false, "payloadMoves": false, "moves": false},
  {"name": "a pop draws at once", "previousDepth": 2, "depth": 1, "echo": false, "dimmed": false, "wasDimmed": false, "reduceMotion": false, "payloadMoves": false, "moves": false},
  {"name": "the render after a control's change draws at once", "previousDepth": 0, "depth": 0, "echo": true, "dimmed": false, "wasDimmed": false, "reduceMotion": false, "payloadMoves": false, "moves": false},
  {"name": "nothing moves while dimmed", "previousDepth": 0, "depth": 0, "echo": false, "dimmed": true, "wasDimmed": true, "reduceMotion": false, "payloadMoves": true, "moves": false},
  {"name": "the frame the screen dims in draws at once", "previousDepth": 0, "depth": 0, "echo": false, "dimmed": true, "wasDimmed": false, "reduceMotion": false, "payloadMoves": true, "moves": false},
  {"name": "the frame the screen comes back on in draws at once", "previousDepth": 0, "depth": 0, "echo": false, "dimmed": false, "wasDimmed": true, "reduceMotion": false, "payloadMoves": true, "moves": false},
  {"name": "nothing moves under reduced motion", "previousDepth": 0, "depth": 0, "echo": false, "dimmed": false, "wasDimmed": false, "reduceMotion": true, "payloadMoves": true, "moves": false}
]`,
  minimal: `{"version": 1, "canGoBack": false, "renderId": 1, "depth": 0, "screen": {"body": []}}`,
  withRenderIdAndDepth: `{"version": 1, "canGoBack": true, "renderId": 3, "depth": 1, "screen": {"body": []}}`,
  withoutDepth: `{"version": 1, "canGoBack": false, "renderId": 7, "screen": {"body": []}}`,
  withoutRenderId: `{"version": 1, "canGoBack": true, "depth": 2, "screen": {"body": []}}`,
  withoutRenderIdOrDepth: `{"version": 1, "canGoBack": false, "screen": {"body": []}}`,
  newerVersionReshaped: `{"version": 2, "screen": "reshaped"}`,
  notJson: `not json at all`,
  emptyObject: `{}`,
} as const

export type RenderTreeCaseId = keyof typeof RENDER_TREE_CASES

/** Indents every line of a case after the first, for a literal that opens on the current line. */
export const continuedLines = (id: RenderTreeCaseId, indent: number): string =>
  RENDER_TREE_CASES[id]
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${' '.repeat(indent)}${line}`))
    .join('\n')
