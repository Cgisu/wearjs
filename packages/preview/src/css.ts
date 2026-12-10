import { DEFAULT_THEME } from './theme'

/**
 * Stylesheet for both skins and the device frames. Plain CSS with no images or
 * web fonts. Semantic colors come from `--wear-*` custom properties, which
 * `renderPreview` sets on the frame from the payload's theme.
 */
export const PREVIEW_CSS = `
.wear-preview { display: inline-block; padding: 16px; outline: none; box-sizing: content-box; }
.wear-device {
  --wear-accent: ${DEFAULT_THEME.accent};
  --wear-positive: ${DEFAULT_THEME.positive};
  --wear-warning: ${DEFAULT_THEME.warning};
  --wear-critical: ${DEFAULT_THEME.critical};
  --wear-muted: ${DEFAULT_THEME.muted};
  --wear-fg: #ededf0;
  --wear-fill: rgba(255, 255, 255, 0.12);
  --wear-hairline: rgba(255, 255, 255, 0.14);
  position: relative; box-sizing: border-box; overflow: hidden;
  background: #000; color: var(--wear-fg);
  box-shadow: 0 0 0 8px #26262b, 0 0 0 9px #46464d, 0 10px 28px rgba(0, 0, 0, 0.45);
  -webkit-font-smoothing: antialiased; text-size-adjust: 100%;
}
.wear-device *, .wear-device *::before, .wear-device *::after { box-sizing: border-box; }
.wear-device.wear-shape-round { border-radius: 50%; }
.wear-device.wear-shape-rect { border-radius: 38px; }
.wear-device button { font: inherit; color: inherit; border: 0; margin: 0; cursor: pointer; text-align: inherit; }
.wear-device p, .wear-device h1, .wear-device h2, .wear-device ul { margin: 0; }
.wear-screen {
  height: 100%; overflow-y: auto; overflow-x: hidden; scrollbar-width: none;
  overscroll-behavior: contain;
}
.wear-screen::-webkit-scrollbar { display: none; }
.wear-body { display: flex; flex-direction: column; }
.wear-highlight { outline: 2px dashed var(--wear-accent); outline-offset: 2px; }
.wear-picking, .wear-picking * { cursor: crosshair !important; }
.wear-pick-hover { outline: 2px solid var(--wear-accent); outline-offset: 2px; }

.wear-color-default { --wear-c: var(--wear-fg); }
.wear-color-accent { --wear-c: var(--wear-accent); }
.wear-color-positive { --wear-c: var(--wear-positive); }
.wear-color-warning { --wear-c: var(--wear-warning); }
.wear-color-critical { --wear-c: var(--wear-critical); }
.wear-color-muted { --wear-c: var(--wear-muted); }
.wear-text { color: var(--wear-c); }
.wear-metric-value { color: var(--wear-c); }

.wear-text.wear-role-title { font-weight: 600; }
.wear-text.wear-role-body { font-weight: 400; }
.wear-metric { display: flex; flex-direction: column; align-items: center; padding: 2px 0; }
.wear-metric-label { font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; color: var(--wear-muted); }
.wear-metric-row { display: flex; align-items: baseline; gap: 3px; }
.wear-metric-value { font-size: 30px; font-weight: 600; line-height: 1.15; }
.wear-metric-unit { font-size: 12px; color: var(--wear-muted); }
.wear-list { display: flex; flex-direction: column; gap: 6px; }
.wear-row { display: flex; flex-direction: column; width: 100%; background: var(--wear-fill); }
.wear-row-label { font-weight: 500; }
.wear-row-detail { font-size: 11px; color: var(--wear-muted); }
.wear-button { display: block; width: 100%; background: var(--wear-fill); padding: 9px 14px; text-align: center; font-weight: 500; }
.wear-button-primary { background: var(--wear-accent); color: #04120a; }
.wear-button-destructive { color: var(--wear-critical); }
.wear-ring { position: relative; width: 76px; height: 76px; margin: 6px auto; }
.wear-ring-svg { width: 100%; height: 100%; display: block; }
.wear-ring-track { stroke: var(--wear-hairline); stroke-width: 3.2; }
.wear-ring-value { stroke: var(--wear-c); stroke-width: 3.2; stroke-linecap: round; }
.wear-ring-label {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  padding: 14px; text-align: center; font-size: 10px; line-height: 1.1; color: var(--wear-fg);
}
.wear-spacer { flex: 0 0 12px; }
.wear-card { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px; background: rgba(255, 255, 255, 0.08); border-radius: 18px; }
.wear-toggle { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; background: none; padding: 6px 0; }
.wear-toggle-track { position: relative; flex: none; background: rgba(255, 255, 255, 0.25); transition: background 0.15s; }
.wear-toggle-thumb { position: absolute; background: #fff; transition: transform 0.15s; }
.wear-toggle.wear-on .wear-toggle-track { background: var(--wear-accent); }
.wear-section-header { font-size: 11px; font-weight: 400; letter-spacing: 0.04em; text-transform: uppercase; color: var(--wear-muted); padding-top: 6px; }
.wear-divider { border: 0; height: 1px; background: var(--wear-hairline); margin: 4px 0; width: 100%; }
.wear-icon { display: block; flex: none; align-self: center; color: var(--wear-c, currentColor); }
.wear-icon-fill { fill: currentColor; stroke: currentColor; stroke-width: 1; stroke-linejoin: round; }
.wear-icon-stroke { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.wear-icon-small { width: 16px; height: 16px; }
.wear-icon-medium { width: 24px; height: 24px; }
.wear-icon-large { width: 36px; height: 36px; }
.wear-icon-inline { width: 18px; height: 18px; color: currentColor; }
.wear-button-icon { display: flex; align-items: center; justify-content: center; gap: 6px; }
.wear-row-icon { flex-direction: row; align-items: center; gap: 8px; }
.wear-row-text { display: flex; flex-direction: column; min-width: 0; }
.wear-skin-watchos .wear-row-icon, .wear-skin-wearos .wear-row-icon { align-items: center; }
.wear-skin-watchos .wear-row-text { align-items: flex-start; text-align: left; }
.wear-image { display: block; width: 100%; height: auto; flex: none; max-width: 100%; }
.wear-image-contain { object-fit: contain; }
.wear-image-cover { object-fit: cover; }
.wear-image-missing { min-height: 48px; border: 1px dashed var(--wear-hairline); background: var(--wear-fill); font-size: 11px; color: var(--wear-muted); }
.wear-image-placeholder {
  display: flex; align-items: center; justify-content: center; min-height: 48px; padding: 6px;
  border: 1px dashed var(--wear-hairline); background: var(--wear-fill); overflow: hidden;
  font-size: 11px; color: var(--wear-muted); text-align: center; word-break: break-all;
}
.wear-control-label { display: block; font-size: 11px; color: var(--wear-muted); padding-bottom: 2px; }
.wear-slider, .wear-stepper { display: flex; flex-direction: column; width: 100%; padding: 4px 0; }
.wear-slider-row, .wear-stepper-row { display: flex; align-items: center; gap: 6px; width: 100%; }
.wear-device .wear-step-button { flex: none; width: 32px; height: 32px; border-radius: 50%; padding: 0; text-align: center; font-size: 18px; line-height: 32px; background: var(--wear-fill); }
.wear-step-button[disabled] { opacity: 0.35; cursor: default; }
.wear-slider-track { position: relative; flex: 1; min-width: 0; height: 12px; border-radius: 999px; background: var(--wear-hairline); overflow: hidden; outline-offset: 2px; }
.wear-slider-track:focus-visible, .wear-stepper-value:focus-visible { outline: 2px solid var(--wear-accent); }
.wear-slider-fill { position: absolute; left: 0; top: 0; bottom: 0; background: var(--wear-c, var(--wear-accent)); border-radius: 999px; }
.wear-stepper-value { flex: 1; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; outline-offset: 2px; }
.wear-picker { display: flex; flex-direction: column; width: 100%; padding: 4px 0; text-align: left; }
.wear-picker-value { font-weight: 600; font-variant-numeric: tabular-nums; }
.wear-wheel { display: flex; flex-direction: column; align-items: center; width: 100%; border-radius: 12px; background: var(--wear-fill); padding: 2px 0; outline-offset: 2px; cursor: ns-resize; user-select: none; }
.wear-wheel:focus-visible, .wear-wheel:focus { outline: 2px solid var(--wear-accent); }
.wear-wheel-row { min-height: 1.3em; line-height: 1.3; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.wear-wheel-prev, .wear-wheel-next { font-size: 12px; color: var(--wear-muted); cursor: pointer; }
.wear-wheel-current { font-size: 20px; font-weight: 600; }
.wear-picker-field { display: flex; flex-direction: column; width: 100%; padding: 8px 16px; border-radius: 24px; background: #16181c; text-align: center; }
.wear-picker-field[disabled] { opacity: 0.5; cursor: default; }
.wear-picker-field-value { font-size: 12px; color: var(--wear-muted); }
.wear-input-field { display: flex; flex-direction: column; width: 100%; padding: 8px 16px; border-radius: 24px; background: #16181c; text-align: center; }
.wear-input-label { font-size: 14px; }
.wear-device .wear-input-text { width: 100%; min-width: 0; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; font-size: 12px; text-align: inherit; outline: none; }
.wear-input-text::placeholder { color: var(--wear-muted); }
.wear-input-field:focus-within { outline: 2px solid var(--wear-accent); }
.wear-surface { position: absolute; inset: 0; z-index: 3; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 24px; background: #000; }
.wear-surface .wear-wheel { background: transparent; }
.wear-surface .wear-wheel-current { font-size: 28px; }
.wear-surface-label { font-size: 12px; color: var(--wear-muted); }
.wear-device .wear-surface-confirm { width: 36px; height: 36px; border-radius: 50%; padding: 0; text-align: center; font-size: 18px; line-height: 36px; background: var(--wear-accent); color: #04120a; }
.wear-device .wear-surface-close { position: absolute; top: 8px; left: 8px; width: 28px; height: 28px; border-radius: 50%; padding: 0; text-align: center; font-size: 18px; line-height: 28px; background: rgba(60, 60, 64, 0.85); }
.wear-picker-group { display: flex; flex-direction: column; width: 100%; padding: 4px 0; text-align: left; }
.wear-picker-group-row { display: flex; align-items: center; gap: 2px; width: 100%; }
.wear-picker-group-row > .wear-picker-in-group { flex: 1 1 0; min-width: 0; padding: 0; }
.wear-picker-separator { flex: none; font-size: 18px; font-weight: 600; }
.wear-picker-field.wear-picker-group .wear-picker-group-row { justify-content: center; font-size: 12px; color: var(--wear-muted); }
.wear-picker-field.wear-picker-group .wear-picker-in-group { flex: none; }
.wear-surface .wear-picker-group-row { justify-content: center; }
.wear-surface .wear-picker-group-row > .wear-wheel { flex: 1 1 0; min-width: 0; }
.wear-chip-row { display: flex; gap: 6px; }
.wear-chip { flex: none; display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 6px 12px; border-radius: 999px; background: var(--wear-fill); font-size: 13px; font-weight: 500; white-space: nowrap; }
.wear-chip-selected { background: var(--wear-accent); color: #04120a; }
.wear-chip .wear-icon-inline { width: 14px; height: 14px; }
.wear-unsupported { font-size: 11px; color: var(--wear-muted); }
.wear-gap-none { gap: 0; }
.wear-gap-small { gap: 4px; }
.wear-gap-medium { gap: 8px; }
.wear-gap-large { gap: 12px; }
.wear-stack { display: flex; flex-direction: column; width: 100%; }
.wear-stack.wear-align-start { align-items: flex-start; }
.wear-stack.wear-align-center { align-items: center; }
.wear-stack.wear-align-end { align-items: flex-end; }
.wear-stack.wear-align-start > .wear-text { text-align: start; }
.wear-stack.wear-align-center > .wear-text { text-align: center; }
.wear-stack.wear-align-end > .wear-text { text-align: end; }
.wear-stack.wear-align-start > .wear-metric { align-items: flex-start; }
.wear-stack.wear-align-end > .wear-metric { align-items: flex-end; }
.wear-stack > .wear-icon { align-self: auto; }
.wear-stack:not(.wear-align-center) > .wear-ring { margin-left: 0; margin-right: 0; }
.wear-layout-row { display: flex; flex-direction: row; align-items: center; width: 100%; }
.wear-layout-row > * { flex: none; min-width: 0; }
.wear-layout-row > .wear-spacer { flex: 1 1 0; }
.wear-layout-row.wear-gap-small:not(.wear-arrange-equal) > .wear-spacer { margin-left: -4px; }
.wear-layout-row.wear-gap-medium:not(.wear-arrange-equal) > .wear-spacer { margin-left: -8px; }
.wear-layout-row.wear-gap-large:not(.wear-arrange-equal) > .wear-spacer { margin-left: -12px; }
.wear-layout-row.wear-arrange-start { justify-content: flex-start; }
.wear-layout-row.wear-arrange-center { justify-content: center; }
.wear-layout-row.wear-arrange-end { justify-content: flex-end; }
.wear-layout-row.wear-arrange-equal { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); justify-items: center; }
.wear-layout-row.wear-align-top { align-items: start; }
.wear-layout-row.wear-align-center { align-items: center; }
.wear-layout-row.wear-align-bottom { align-items: end; }
.wear-layout-row > .wear-button { width: auto; }
.wear-layout-row.wear-arrange-equal > .wear-button { width: 100%; }
.wear-layout-row > .wear-image { width: auto; max-width: none; }
.wear-layout-row > .wear-ring { margin: 6px 0; }
.wear-layout-row > .wear-icon { align-self: auto; }
.wear-layout-row > .wear-text { white-space: nowrap; }
.wear-layout-row .wear-metric-value { font-size: 24px; }
.wear-layout-row > .wear-stack { width: auto; }
.wear-button-glyph { padding: 9px; }
.wear-layout-row.wear-row-stacked { display: flex; flex-direction: column; align-items: center; }
.wear-layout-row.wear-row-stacked.wear-arrange-start { align-items: flex-start; }
.wear-layout-row.wear-row-stacked.wear-arrange-end { align-items: flex-end; }
.wear-layout-row.wear-row-stacked > .wear-spacer { display: none; }
.wear-layout-row.wear-row-stacked > .wear-text { white-space: normal; }
.wear-layout-row.wear-row-measure { display: flex; flex-direction: row; }
.wear-layout-row.wear-row-measure > * { flex: none; }
.wear-layout-row.wear-row-measure > :is(.wear-text, .wear-button, .wear-metric, .wear-stack, .wear-unsupported) { width: max-content; max-width: none; }
.wear-layout-row.wear-row-measure > .wear-spacer { width: 0; }
.wear-update-message { font-size: 12px; text-align: center; padding: 24px 18px; }
.wear-device .wear-back { position: absolute; z-index: 2; width: 28px; height: 28px; border-radius: 50%; background: rgba(60, 60, 64, 0.85); font-size: 20px; line-height: 26px; text-align: center; padding: 0; }

/* watchOS: rounded-rectangle screen, system font, capsule rows, pill switch. */
.wear-skin-watchos {
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif;
  font-size: 15px; line-height: 1.25;
}
.wear-skin-watchos .wear-screen { padding: 10px 8px 14px; }
.wear-skin-watchos .wear-body { gap: 8px; }
.wear-skin-watchos .wear-title { font-size: 15px; font-weight: 600; padding: 2px 4px 8px; }
.wear-skin-watchos .wear-back { top: 8px; left: 8px; }
.wear-skin-watchos.wear-device:has(.wear-back) .wear-title { padding-left: 34px; }
.wear-skin-watchos .wear-text { text-align: left; }
.wear-skin-watchos .wear-role-title { font-size: 17px; }
.wear-skin-watchos .wear-role-caption { font-size: 11px; }
.wear-skin-watchos .wear-row { border-radius: 999px; padding: 10px 14px; align-items: flex-start; text-align: left; }
.wear-skin-watchos .wear-button { border-radius: 999px; }
.wear-skin-watchos .wear-toggle-track { width: 51px; height: 31px; border-radius: 999px; }
.wear-skin-watchos .wear-toggle-thumb { top: 2px; left: 2px; width: 27px; height: 27px; border-radius: 50%; }
.wear-skin-watchos .wear-toggle.wear-on .wear-toggle-thumb { transform: translateX(20px); }
.wear-skin-watchos .wear-chip-row { overflow-x: auto; scrollbar-width: none; }
.wear-skin-watchos .wear-chip-row::-webkit-scrollbar { display: none; }
.wear-skin-watchos .wear-slider, .wear-skin-watchos .wear-stepper { text-align: left; }
.wear-skin-watchos .wear-picker-field { align-items: flex-start; padding: 8px 14px; border-radius: 16px; background: var(--wear-fill); text-align: left; }
.wear-skin-watchos .wear-input-field { align-items: flex-start; padding: 8px 14px; border-radius: 16px; background: var(--wear-fill); text-align: left; }
.wear-skin-watchos .wear-input-label { font-size: 11px; color: var(--wear-muted); }
.wear-skin-watchos.wear-device .wear-input-text { font-size: 15px; font-weight: 600; }
.wear-skin-watchos .wear-picker-field-label { font-size: 11px; color: var(--wear-muted); }
.wear-skin-watchos.wear-device .wear-surface-confirm { width: 100%; border-radius: 999px; background: var(--wear-fill); color: inherit; }
.wear-skin-watchos .wear-picker-field-value { font-size: 15px; font-weight: 600; color: inherit; }
.wear-skin-watchos .wear-picker-field.wear-picker-group .wear-picker-group-row { justify-content: flex-start; font-size: 15px; font-weight: 600; color: inherit; }

/* Wear OS: round screen, Roboto-style stack, chips, centered content. */
.wear-skin-wearos {
  font-family: Roboto, 'Google Sans', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
  font-size: 14px; line-height: 1.3; text-align: center;
}
.wear-skin-wearos .wear-screen { padding: 30px 18px 40px; }
.wear-skin-wearos.wear-shape-rect .wear-screen { padding: 14px 12px 18px; }
.wear-skin-wearos .wear-body { gap: 6px; align-items: stretch; }
.wear-skin-wearos .wear-title { font-size: 14px; font-weight: 500; padding-bottom: 8px; }
.wear-skin-wearos .wear-back { top: 6px; left: 50%; margin-left: -14px; }
.wear-skin-wearos .wear-back ~ .wear-screen { padding-top: 38px; }
.wear-skin-wearos .wear-role-title { font-size: 16px; font-weight: 500; }
.wear-skin-wearos .wear-role-caption { font-size: 12px; }
.wear-skin-wearos .wear-row { border-radius: 24px; padding: 8px 16px; align-items: center; text-align: center; background: #16181c; }
.wear-skin-wearos .wear-button { border-radius: 24px; background: #16181c; }
.wear-skin-wearos .wear-button-primary { background: var(--wear-accent); }
.wear-skin-wearos .wear-card { border-radius: 16px; background: #16181c; }
.wear-skin-wearos .wear-toggle { background: #16181c; border-radius: 24px; padding: 8px 14px; text-align: left; }
.wear-skin-wearos .wear-toggle-track { width: 36px; height: 20px; border-radius: 999px; }
.wear-skin-wearos .wear-toggle-thumb { top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; }
.wear-skin-wearos .wear-toggle.wear-on .wear-toggle-thumb { transform: translateX(16px); }
.wear-skin-wearos .wear-chip-row { flex-wrap: wrap; justify-content: center; }
.wear-skin-wearos .wear-chip { background: #16181c; padding: 5px 12px; }
.wear-skin-wearos .wear-chip-selected { background: var(--wear-accent); }
.wear-skin-wearos .wear-slider-row, .wear-skin-wearos .wear-stepper-row { background: #16181c; border-radius: 24px; padding: 4px 6px; }
.wear-skin-wearos .wear-step-button { background: rgba(255, 255, 255, 0.1); }
.wear-skin-wearos .wear-slider, .wear-skin-wearos .wear-stepper { align-items: center; }
.wear-skin-wearos .wear-section-header { font-size: 11px; padding-top: 10px; padding-bottom: 2px; }
@keyframes wear-value-in { from { opacity: 0; } to { opacity: 1; } }
.wear-value-moved { animation: wear-value-in 200ms ease-out; }
@media (prefers-reduced-motion: reduce) { .wear-toggle-track, .wear-toggle-thumb { transition: none; } .wear-value-moved { animation: none; } }
.wear-dimmed .wear-value-moved { animation: none; }
.wear-dimmed .wear-dimmed-hide { visibility: hidden; }
.wear-dimmed .wear-toggle-track, .wear-dimmed .wear-toggle-thumb { transition: none; }
.wear-skin-watchos.wear-dimmed .wear-screen { filter: brightness(0.55); }
.wear-dimmed .wear-card, .wear-dimmed .wear-button, .wear-dimmed .wear-chip, .wear-dimmed .wear-list button, .wear-dimmed .wear-step-button { background: transparent; box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.35); }
.wear-dimmed .wear-button-primary, .wear-dimmed .wear-chip-selected { color: var(--wear-accent); box-shadow: inset 0 0 0 1.5px var(--wear-accent); }
.wear-dimmed .wear-image { opacity: 0.5; }
.wear-skin-wearos.wear-dimmed, .wear-skin-wearos.wear-dimmed .wear-screen { background: #000; }
.wear-skin-wearos.wear-dimmed .wear-toggle-track { background: transparent; box-shadow: inset 0 0 0 1px #6e6e76; }
`
