/**
 * Stylesheet of the preview page: preview left and console right. Dark by
 * default; the page sets `data-scheme` (`light` or `dark`) and `data-contrast`
 * (`normal` or `more`) on `.wear-page` from the system or the embedding host.
 */
export const PAGE_CSS = `
html, body { margin: 0; height: 100%; }
body { background: #15171a; color: #d7dae0; font: 13px/1.4 system-ui, sans-serif; }
.wear-page {
  --wp-bg: #15171a; --wp-bar: #1d2024; --wp-side: #1a1c20; --wp-border: #2c3036; --wp-rule: #22252a;
  --wp-fg: #d7dae0; --wp-muted: #9aa1ac; --wp-control: #262a30; --wp-control-border: #3a3f47;
  --wp-active: #34506f; --wp-active-border: #5b86b5; --wp-link: #8fb4e8;
  --wp-ok: #6fcf8a; --wp-warn: #e0b254; --wp-error: #f07178; --wp-error-bg: #2a1d1f; --wp-error-border: #5a2f34;
  --wp-overlay: rgba(21, 23, 26, 0.96); --wp-focus: #8fb4e8; --wp-focus-width: 2px;
  display: flex; flex-direction: column; height: 100vh; background: var(--wp-bg); color: var(--wp-fg);
}
.wear-page[data-scheme='light'] {
  --wp-bg: #eceef2; --wp-bar: #ffffff; --wp-side: #ffffff; --wp-border: #d5d9e0; --wp-rule: #e6e9ee;
  --wp-fg: #1b1f27; --wp-muted: #596273; --wp-control: #ffffff; --wp-control-border: #b9c0cc;
  --wp-active: #dfe9fc; --wp-active-border: #1a56c8; --wp-link: #1a56c8;
  --wp-ok: #17703f; --wp-warn: #7a5200; --wp-error: #b3212a; --wp-error-bg: #fcebec; --wp-error-border: #e6b3b7;
  --wp-overlay: rgba(255, 255, 255, 0.97); --wp-focus: #1a56c8;
}
.wear-page[data-contrast='more'] {
  --wp-bg: Canvas; --wp-bar: Canvas; --wp-side: Canvas; --wp-border: CanvasText; --wp-rule: CanvasText;
  --wp-fg: CanvasText; --wp-muted: CanvasText; --wp-control: Canvas; --wp-control-border: CanvasText;
  --wp-active: Canvas; --wp-active-border: CanvasText; --wp-link: LinkText; --wp-error-bg: Canvas;
  --wp-error-border: CanvasText; --wp-overlay: Canvas; --wp-focus: CanvasText; --wp-focus-width: 3px;
}
.wear-page[data-contrast='more'][data-scheme='dark'] { --wp-ok: #7dffa9; --wp-warn: #ffd84d; --wp-error: #ffa3a8; }
.wear-page[data-contrast='more'][data-scheme='light'] { --wp-ok: #005a24; --wp-warn: #6b4500; --wp-error: #a1000f; }
.wear-page :focus-visible { outline: var(--wp-focus-width) solid var(--wp-focus); outline-offset: 1px; }
.wear-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; background: var(--wp-bar); border-bottom: 1px solid var(--wp-border); }
.wear-toolbar select, .wear-toolbar button, .wear-console-head button { background: var(--wp-control); color: inherit; border: 1px solid var(--wp-control-border); border-radius: 4px; padding: 3px 8px; font: inherit; }
.wear-toolbar button, .wear-console-head button { cursor: pointer; }
.wear-recording-note { flex: 1 1 240px; min-width: 0; color: var(--wp-muted); font-size: 12px; overflow-wrap: anywhere; }
.wear-recording-note:empty { display: none; }
.wear-status { margin-left: auto; color: var(--wp-muted); }
.wear-status-ok { color: var(--wp-ok); }
.wear-status-warn { color: var(--wp-warn); }
.wear-status-error { color: var(--wp-error); }
.wear-main { display: flex; flex: 1; min-height: 0; }
.wear-stage { position: relative; flex: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; align-content: center; gap: 20px 24px; min-width: 0; overflow: auto; padding: 16px; }
.wear-watch { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.wear-watch-caption { margin: 0; color: var(--wp-muted); font-size: 12px; }
.wear-build-error { position: absolute; inset: 0; margin: 0; padding: 16px; overflow: auto; background: var(--wp-overlay); color: var(--wp-error); font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; }
.wear-build-error[hidden] { display: none; }
.wear-runtime-error { position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; padding: 8px 10px; background: var(--wp-error-bg); border: 1px solid var(--wp-error-border); border-radius: 6px; color: var(--wp-error); font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
.wear-runtime-error[hidden] { display: none; }
.wear-runtime-error-text { flex: 1 1 100%; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-runtime-error button { background: none; border: 0; padding: 0; color: var(--wp-link); font: inherit; cursor: pointer; text-decoration: underline; }
.wear-runtime-error button[hidden] { display: none; }
.wear-runtime-error-close { margin-left: auto; color: var(--wp-muted); text-decoration: none; }
.wear-runtime-error-note { color: var(--wp-warn); }
.wear-console { display: flex; flex-direction: column; width: 380px; min-height: 0; border-left: 1px solid var(--wp-border); background: var(--wp-side); }
.wear-console-head { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--wp-border); }
.wear-console-title { font-weight: 600; }
.wear-console-errors { margin-left: auto; color: var(--wp-muted); }
.wear-console-errors.wear-has-errors { color: var(--wp-error); }
.wear-console-list { flex: 1; margin: 0; padding: 0; overflow: auto; list-style: none; font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
.wear-entry { padding: 2px 12px; border-bottom: 1px solid var(--wp-rule); white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-entry-render, .wear-entry-bridge { color: var(--wp-muted); }
.wear-entry-action, .wear-entry-navigation { color: var(--wp-link); }
.wear-entry-error { color: var(--wp-error); background: var(--wp-error-bg); }
.wear-toolbar button.wear-active { background: var(--wp-active); border-color: var(--wp-active-border); font-weight: 600; }
.wear-page[data-contrast='more'] .wear-toolbar button.wear-active { outline: 1px solid CanvasText; }
.wear-toolbar button[hidden], .wear-toolbar select[hidden], .wear-watch[hidden], .wear-watch-caption[hidden] { display: none; }
.wear-panel-root { display: flex; flex-direction: column; flex: 0 0 55%; min-width: 380px; min-height: 0; overflow: hidden; border-left: 1px solid var(--wp-border); background: var(--wp-side); }
.wear-panel-root > * { flex: 1; min-height: 0; min-width: 0; }
@media (prefers-reduced-motion: reduce) {
  .wear-page *, .wear-page *::before, .wear-page *::after { transition: none !important; animation: none !important; }
}
@media (max-width: 900px) {
  .wear-has-panel-root .wear-main { flex-direction: column; }
  .wear-panel-root { flex: 0 0 60%; min-width: 0; border-left: 0; border-top: 1px solid var(--wp-border); }
}
@media (max-width: 720px) {
  .wear-main { flex-direction: column; }
  .wear-console { width: auto; height: 40%; border-left: 0; border-top: 1px solid var(--wp-border); }
}
`
