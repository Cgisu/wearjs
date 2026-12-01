/** Stylesheet of the preview page: dark, neutral, preview left and console right. */
export const PAGE_CSS = `
html, body { margin: 0; height: 100%; }
body { background: #15171a; color: #d7dae0; font: 13px/1.4 system-ui, sans-serif; }
.wear-page { display: flex; flex-direction: column; height: 100vh; }
.wear-toolbar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #1d2024; border-bottom: 1px solid #2c3036; }
.wear-toolbar select, .wear-toolbar button, .wear-console-head button { background: #262a30; color: inherit; border: 1px solid #3a3f47; border-radius: 4px; padding: 3px 8px; font: inherit; }
.wear-toolbar button, .wear-console-head button { cursor: pointer; }
.wear-status { margin-left: auto; color: #9aa1ac; }
.wear-status-ok { color: #6fcf8a; }
.wear-status-warn { color: #e0b254; }
.wear-status-error { color: #f07178; }
.wear-main { display: flex; flex: 1; min-height: 0; }
.wear-stage { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; min-width: 0; overflow: auto; padding: 16px; }
.wear-build-error { position: absolute; inset: 0; margin: 0; padding: 16px; overflow: auto; background: rgba(21, 23, 26, 0.96); color: #f07178; font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; }
.wear-build-error[hidden] { display: none; }
.wear-runtime-error { position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; padding: 8px 10px; background: #2a1d1f; border: 1px solid #5a2f34; border-radius: 6px; color: #f07178; font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
.wear-runtime-error[hidden] { display: none; }
.wear-runtime-error-text { flex: 1 1 100%; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-runtime-error button { background: none; border: 0; padding: 0; color: #8fb4e8; font: inherit; cursor: pointer; text-decoration: underline; }
.wear-runtime-error button[hidden] { display: none; }
.wear-runtime-error-close { margin-left: auto; color: #9aa1ac; text-decoration: none; }
.wear-runtime-error-note { color: #e0b254; }
.wear-console { display: flex; flex-direction: column; width: 380px; min-height: 0; border-left: 1px solid #2c3036; background: #1a1c20; }
.wear-console-head { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid #2c3036; }
.wear-console-title { font-weight: 600; }
.wear-console-errors { margin-left: auto; color: #9aa1ac; }
.wear-console-errors.wear-has-errors { color: #f07178; }
.wear-console-list { flex: 1; margin: 0; padding: 0; overflow: auto; list-style: none; font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
.wear-entry { padding: 2px 12px; border-bottom: 1px solid #22252a; white-space: pre-wrap; overflow-wrap: anywhere; }
.wear-entry-render, .wear-entry-bridge { color: #7d8590; }
.wear-entry-action, .wear-entry-navigation { color: #8fb4e8; }
.wear-entry-error { color: #f07178; background: #2a1d1f; }
.wear-toolbar button.wear-active { background: #34506f; border-color: #5b86b5; }
.wear-toolbar button[hidden], .wear-toolbar select[hidden], .wear-watch[hidden] { display: none; }
.wear-panel-root { display: flex; flex-direction: column; flex: 0 0 55%; min-width: 380px; min-height: 0; overflow: hidden; border-left: 1px solid #2c3036; background: #1a1c20; }
.wear-panel-root > * { flex: 1; min-height: 0; min-width: 0; }
@media (max-width: 900px) {
  .wear-has-panel-root .wear-main { flex-direction: column; }
  .wear-panel-root { flex: 0 0 60%; min-width: 0; border-left: 0; border-top: 1px solid #2c3036; }
}
@media (max-width: 720px) {
  .wear-main { flex-direction: column; }
  .wear-console { width: auto; height: 40%; border-left: 0; border-top: 1px solid #2c3036; }
}
`
