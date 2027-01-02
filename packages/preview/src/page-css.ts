/**
 * Stylesheet of the preview page: the bar, the watch and beside it (above it
 * in a narrow window) the inspector or the console. Dark by
 * default; the page sets `data-scheme` (`light` or `dark`) and `data-contrast`
 * (`normal` or `more`) on `.wear-page` from the system or the embedding host.
 */
export const PAGE_CSS = `
html, body { margin: 0; height: 100%; }
body { background: #16191f; color: #e4e8ee; font: 13px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.wear-page {
  --wp-bg: #101318; --wp-bar: #16191f; --wp-side: #16191f; --wp-border: #343c48; --wp-rule: #262c35;
  --wp-fg: #e4e8ee; --wp-muted: #9aa5b5; --wp-control: #16191f; --wp-control-hover: #1e232b; --wp-control-border: #343c48;
  --wp-active: #1f3157; --wp-active-border: #7eaaff; --wp-link: #7eaaff;
  --wp-ok: #6fd69a; --wp-warn: #f2c35b; --wp-error: #ff8c92; --wp-error-bg: #3d1d21; --wp-error-border: #6d343a;
  --wp-focus: #9bbcff; --wp-focus-width: 2px;
  display: flex; flex-direction: column; height: 100vh; background: var(--wp-bg); color: var(--wp-fg);
}
.wear-page[data-scheme='light'] {
  --wp-bg: #eceff3; --wp-bar: #ffffff; --wp-side: #ffffff; --wp-border: #d5d9e0; --wp-rule: #e6e9ee;
  --wp-fg: #1b1f27; --wp-muted: #596273; --wp-control: #ffffff; --wp-control-hover: #f4f5f7; --wp-control-border: #d5d9e0;
  --wp-active: #dfe9fc; --wp-active-border: #1a56c8; --wp-link: #1a56c8;
  --wp-ok: #17703f; --wp-warn: #7a5200; --wp-error: #b3212a; --wp-error-bg: #fcebec; --wp-error-border: #e6b3b7;
  --wp-focus: #1a56c8;
}
.wear-page[data-contrast='more'] {
  --wp-bg: Canvas; --wp-bar: Canvas; --wp-side: Canvas; --wp-border: CanvasText; --wp-rule: CanvasText;
  --wp-fg: CanvasText; --wp-muted: CanvasText; --wp-control: Canvas; --wp-control-hover: Canvas; --wp-control-border: CanvasText;
  --wp-active: Canvas; --wp-active-border: CanvasText; --wp-link: LinkText; --wp-error-bg: Canvas;
  --wp-error-border: CanvasText; --wp-focus: CanvasText; --wp-focus-width: 3px;
}
.wear-page[data-contrast='more'][data-scheme='dark'] { --wp-ok: #7dffa9; --wp-warn: #ffd84d; --wp-error: #ffa3a8; }
.wear-page[data-contrast='more'][data-scheme='light'] { --wp-ok: #005a24; --wp-warn: #6b4500; --wp-error: #a1000f; }
.wear-page :focus-visible { outline: var(--wp-focus-width) solid var(--wp-focus); outline-offset: 1px; }
.wear-page [hidden] { display: none !important; }
.wear-toolbar { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 8px 14px; background: var(--wp-bar); border-bottom: 1px solid var(--wp-border); }
.wear-app-name { margin: 0 4px 0 0; max-width: 260px; overflow: hidden; font-size: 14px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.wear-toolbar button, .wear-toolbar select, .wear-stage-tools button, .wear-stage-tools select, .wear-console-head button { max-width: 100%; padding: 4px 11px; background: var(--wp-control); border: 1px solid var(--wp-control-border); border-radius: 7px; color: inherit; font: inherit; }
.wear-toolbar button, .wear-stage-tools button, .wear-console-head button { cursor: pointer; }
.wear-toolbar button:hover, .wear-stage-tools button:hover, .wear-console-head button:hover { background: var(--wp-control-hover); }
:is(.wear-toolbar, .wear-stage-tools) button:is([aria-pressed='true'], [aria-checked='true']) { background: var(--wp-active); border-color: var(--wp-active-border); color: var(--wp-link); font-weight: 600; }
.wear-page[data-contrast='more'] :is(.wear-toolbar, .wear-stage-tools) button:is([aria-pressed='true'], [aria-checked='true']) { outline: 2px solid CanvasText; }
.wear-toolbar .wear-quiet { background: none; border-color: transparent; color: var(--wp-muted); }
.wear-targets { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.wear-targets button { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wear-bar-room { flex: 1 1 0; }
.wear-recording-note { flex: 1 1 100%; min-width: 0; color: var(--wp-muted); font-size: 12px; overflow-wrap: anywhere; }
.wear-recording-note:empty { display: none; }
.wear-status { display: inline-flex; align-items: center; gap: 7px; min-width: 0; margin-left: 4px; color: var(--wp-link); font-weight: 600; }
.wear-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.wear-status-ok { color: var(--wp-ok); }
.wear-status-warn { color: var(--wp-warn); }
.wear-status-error { color: var(--wp-error); }
.wear-main { display: flex; flex: 1; min-height: 0; }
.wear-stage { flex: 0 0 330px; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: auto; }
.wear-watches { flex: 1 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; align-content: center; gap: 20px 24px; padding: 20px 16px 8px; }
.wear-watch { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.wear-watch-caption { margin: 0; color: var(--wp-muted); font-size: 12px; }
.wear-stage-side { flex: none; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 8px 16px 16px; }
.wear-stage-note { margin: 0; max-width: 270px; color: var(--wp-muted); text-align: center; }
.wear-stage-tools { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
.wear-widgets { flex: none; display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 4px 12px 18px; }
.wear-widgets-title { margin: 0; color: var(--wp-muted); font-size: 12px; font-weight: 600; }
.wear-widget-row { display: flex; flex-direction: column; align-items: center; gap: 4px; max-width: 100%; }
.wear-stacked .wear-widget-row { flex-flow: row wrap; justify-content: center; }
.wear-widget { --wear-widget-tint: #4ddc8c; --wear-c: var(--wear-widget-tint); display: flex; flex-direction: column; align-items: center; gap: 6px; max-width: 100%; padding: 10px; background: transparent; border: 1px solid transparent; border-radius: 12px; color: inherit; font: inherit; cursor: pointer; }
.wear-widget:hover { background: var(--wp-control-hover); border-color: var(--wp-control-border); }
.wear-widget-name { max-width: 240px; overflow: hidden; color: var(--wp-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.wear-widget-shapes { display: flex; align-items: center; gap: 10px; }
.wear-widget-shapes > span { position: relative; box-sizing: border-box; flex: none; overflow: hidden; background: #000; color: #fff; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; line-height: 1.15; }
.wear-widget-round { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; width: 58px; height: 58px; padding: 8px; border-radius: 50%; }
.wear-widget-round .wear-widget-text { max-width: 100%; overflow: hidden; font-size: 11px; font-weight: 600; text-overflow: clip; white-space: nowrap; }
.wear-widget-round .wear-widget-icon { width: 13px; height: 13px; }
.wear-widget-ring { position: absolute; inset: 0; width: 100%; height: 100%; }
.wear-widget-track, .wear-widget-value { stroke: var(--wear-widget-tint); stroke-width: 2.6; }
.wear-widget-track { opacity: 0.3; }
.wear-widget-value { stroke-linecap: round; }
.wear-widget-card { display: flex; flex-direction: column; justify-content: center; gap: 3px; width: 168px; height: 72px; padding: 8px 12px; border-radius: 16px; text-align: left; }
.wear-widget-head { display: flex; align-items: center; gap: 4px; color: var(--wear-widget-tint); font-size: 13px; font-weight: 600; }
.wear-widget-head .wear-widget-icon { width: 13px; height: 13px; }
.wear-widget-label, .wear-widget-line, .wear-widget-big { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wear-widget-line { font-size: 13px; }
.wear-widget-big { font-size: 22px; }
.wear-widget-unit { margin-left: 4px; color: #a9afb8; font-size: 13px; }
.wear-widget-bar { display: block; height: 7px; border-radius: 4px; background: color-mix(in srgb, var(--wear-widget-tint) 30%, #000); }
.wear-widget-fill { display: block; height: 100%; border-radius: 4px; background: var(--wear-widget-tint); }
.wear-widget-tile { display: flex; flex-direction: column; align-items: center; width: 124px; height: 124px; padding: 13px 10px 10px; border-radius: 50%; }
.wear-widget-tile > .wear-widget-label { max-width: 70px; font-size: 10px; font-weight: 600; }
.wear-widget-main { position: relative; display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 2px; width: 78px; margin-top: 4px; }
.wear-widget-main .wear-widget-icon { width: 16px; height: 16px; }
.wear-widget-main .wear-widget-text { font-size: 12px; font-weight: 600; }
.wear-widget-number { color: var(--wear-widget-tint); font-size: 24px; font-weight: 600; white-space: nowrap; }
.wear-widget-main .wear-widget-unit { margin: 0; font-size: 11px; }
.wear-stacked .wear-widgets { flex: 1 1 100%; }
.wear-grip { position: relative; flex: 0 0 9px; background: var(--wp-side); border-left: 1px solid var(--wp-border); cursor: col-resize; touch-action: none; }
.wear-grip:hover, .wear-grip:focus-visible, .wear-dragging .wear-grip { background: var(--wp-active); border-color: var(--wp-active-border); }
.wear-grip:focus-visible { outline-offset: -2px; }
.wear-dragging { cursor: col-resize; user-select: none; }
.wear-stacked { flex-direction: column; }
.wear-stacked .wear-stage { flex-flow: row wrap; align-content: center; align-items: center; justify-content: center; }
.wear-stacked .wear-steps { flex: 1 1 200px; width: auto; margin: 12px 0 12px 16px; }
.wear-stacked .wear-watches { flex: 0 1 auto; padding: 12px 8px 12px 16px; }
.wear-stacked .wear-stage-side { flex: 1 1 130px; max-width: 300px; min-width: 0; padding: 12px 16px 12px 8px; }
.wear-stacked .wear-grip { border-left: 0; border-top: 1px solid var(--wp-border); cursor: row-resize; }
.wear-stacked.wear-dragging { cursor: row-resize; }
.wear-run-alert { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 10px 14px; background: var(--wp-error-bg); border-bottom: 1px solid var(--wp-error-border); color: var(--wp-error); overflow-wrap: anywhere; }
.wear-run-alert button { padding: 4px 11px; background: var(--wp-control); border: 1px solid var(--wp-control-border); border-radius: 7px; color: var(--wp-fg); font: inherit; cursor: pointer; }
.wear-run-alert button:hover { background: var(--wp-control-hover); }
.wear-run-alert button:disabled, .wear-toolbar button:disabled { opacity: 0.55; cursor: default; }
.wear-steps { flex: none; align-self: center; display: flex; flex-direction: column; gap: 9px; box-sizing: border-box; width: calc(100% - 32px); max-width: 300px; margin: 16px 16px 0; padding: 14px 18px; list-style: none; background: var(--wp-bar); border: 1px solid var(--wp-border); border-radius: 12px; }
.wear-step { display: flex; flex-wrap: wrap; gap: 0 10px; }
.wear-step small { flex: 1 1 100%; color: var(--wp-muted); font-size: 12px; }
.wear-step-done strong { color: var(--wp-ok); }
.wear-step-stopped strong { color: var(--wp-error); }
.wear-step-next, .wear-step-next strong { color: var(--wp-muted); font-weight: 400; }
.wear-build-error { flex: none; max-height: 45vh; margin: 0; padding: 12px 14px; overflow: auto; background: var(--wp-error-bg); border-bottom: 1px solid var(--wp-error-border); color: var(--wp-error); font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-runtime-error { flex: none; max-height: 45vh; overflow: auto; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; padding: 10px 14px; background: var(--wp-error-bg); border-bottom: 1px solid var(--wp-error-border); color: var(--wp-error); font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
.wear-runtime-error-text { flex: 1 1 100%; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-runtime-error button { background: none; border: 0; padding: 0; color: var(--wp-link); font: inherit; cursor: pointer; text-decoration: underline; }
.wear-runtime-error-close { margin-left: auto; color: var(--wp-muted); text-decoration: none; }
.wear-runtime-error-note { color: var(--wp-warn); }
.wear-console { display: flex; flex: 1 1 0; flex-direction: column; min-width: 0; min-height: 0; background: var(--wp-side); }
.wear-console-head { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--wp-border); }
.wear-console-title { font-weight: 600; }
.wear-console-errors { margin-left: auto; color: var(--wp-muted); }
.wear-console-errors.wear-has-errors { color: var(--wp-error); }
.wear-console-list { flex: 1; margin: 0; padding: 0; overflow: auto; list-style: none; font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
.wear-entry { padding: 2px 12px; border-bottom: 1px solid var(--wp-rule); white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-entry-render, .wear-entry-bridge { color: var(--wp-muted); }
.wear-entry-action, .wear-entry-navigation { color: var(--wp-link); }
.wear-entry-error { color: var(--wp-error); background: var(--wp-error-bg); }
.wear-panel-root { display: flex; flex: 1 1 0; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--wp-side); }
.wear-panel-root > * { flex: 1; min-height: 0; min-width: 0; }
@media (prefers-reduced-motion: reduce) {
  .wear-page *, .wear-page *::before, .wear-page *::after { transition: none !important; animation: none !important; }
}
`
