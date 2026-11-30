// Runs in the DevTools page declared by `devtools_page`. The panel is always
// created; it explains itself when the inspected tab has no wear.js app
// (developer.chrome.com/docs/extensions/reference/api/devtools/panels).
interface DevtoolsPanels {
  create(title: string, iconPath: string, pagePath: string): unknown
}

declare const chrome: { devtools: { panels: DevtoolsPanels } }

chrome.devtools.panels.create('wear.js', 'icons/icon-32.png', 'panel.html')
