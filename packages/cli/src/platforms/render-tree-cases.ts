/**
 * Render-tree payloads that both shell decoders are tested with. The Wear OS
 * parser tests (RenderTreeParseTest, wearos-kotlin-tests.ts) and the watchOS
 * decoder tests (RenderTreeDecodeTests, watchos-swift-tests.ts) embed the same
 * text from here, so a case added here reaches both shells. Each payload is
 * written without leading indentation; the generators indent it to fit.
 */
export const RENDER_TREE_CASES = {
  everyNodeType: `{
  "version": 1,
  "canGoBack": true,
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
  "screen": {"body": [
    {"type": "button", "label": "Plain", "onTap": "h1"},
    {"type": "card", "body": [{"type": "button", "label": "Go", "onTap": "h2", "primaryAction": true}]}
  ]}
}`,
  noPrimaryAction: `{"version": 1, "canGoBack": false, "screen": {"body": [
  {"type": "button", "label": "Plain", "onTap": "h1"}]}}`,
  iconDefaults: `{
  "version": 1,
  "canGoBack": false,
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
  "screen": {"body": [
    {"type": "image", "src": "assets/a.jpg"},
    {"type": "image", "src": "../outside.png", "height": 40},
    {"type": "card", "body": [{"type": "image", "src": "assets/b.png", "alt": ""}]}
  ]}
}`,
  nestedCard: `{
  "version": 1,
  "canGoBack": false,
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
  "theme": {"accent": "#ff8c42", "critical": "#f0645a"},
  "screen": {"body": []}
}`,
  unknownNodeType: `{
  "version": 2,
  "canGoBack": false,
  "screen": {"body": [{"type": "somethingNew"}]}
}`,
  withRenderId: `{"version": 1, "canGoBack": false, "renderId": 7, "screen": {"body": []}}`,
  withDepth: `{"version": 1, "canGoBack": true, "depth": 2, "screen": {"body": []}}`,
  minimal: `{"version": 1, "canGoBack": false, "screen": {"body": []}}`,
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
