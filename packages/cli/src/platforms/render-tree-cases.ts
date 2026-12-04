/**
 * Render-tree payloads that the shell decoders are tested with. The Wear OS
 * parser tests (RenderTreeParseTest, wearos-kotlin-tests.ts) and the watchOS
 * decoder tests (RenderTreeDecodeTests, watchos-swift-tests.ts) embed the same
 * text from here, so a case added here reaches every shell. Each payload is
 * written without leading indentation; the generators indent it to fit.
 * Every payload carries renderId and depth, which the decoders require,
 * except the cases named "without...", which must not decode, and the
 * payloads that test another schema version or text that is not a payload.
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
      {"type": "chip", "label": "Run", "selected": true, "icon": "heart", "onTap": "h6"}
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
    {"type": "card", "body": [{"type": "chip", "label": "B", "selected": false, "onTap": "h5"}]}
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
