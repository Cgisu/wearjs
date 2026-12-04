/**
 * The panel that shows a saved session file in the inspector. Pure functions:
 * the extension reads the file and assigns the page these functions make; the
 * page checks the file with the inspector's `parseSessionFile` and reports
 * back, so the extension itself needs no build of the inspector to run.
 */
import * as path from 'path'
import { escapeHtml, THEME_KINDS } from './webview'

/** The webview type of the panel. */
export const SESSION_VIEW_TYPE = 'wear.session'

/** Where the build puts the inspector's script and stylesheet, inside the extension. */
export const INSPECTOR_DIR = path.join('dist', 'inspector')
export const INSPECTOR_SCRIPT = 'devtools.js'
export const INSPECTOR_STYLE = 'devtools.css'

/** The filter of the open dialog: session files are JSON. */
export const SESSION_FILE_FILTERS = { 'wear.js session': ['json'] }

export const sessionPanelTitle = (name: string): string => `wear.js Session: ${name}`

/**
 * The policy of the panel: the inspector's script and stylesheet from the
 * extension, one inline script allowed by its nonce, and inline styles for the
 * values the inspector sets on its elements. Webview content security policy:
 * code.visualstudio.com/api/extension-guides/webview#content-security-policy
 */
export const sessionPanelCsp = (cspSource: string, nonce: string): string =>
  `default-src 'none'; script-src ${cspSource} 'nonce-${nonce}'; style-src ${cspSource} 'unsafe-inline'; img-src ${cspSource} data:; font-src ${cspSource}`

const escapeAttribute = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** JSON that cannot end the script element it sits in. */
const scriptJson = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

/** The message the page posts when a source frame is clicked. */
export interface OpenMessage {
  type: 'open'
  file: string
  line: number
  column?: number
}

/** What the page reports after reading the file: its name, or why it was refused. */
export type FileMessage = { type: 'opened'; name: string } | { type: 'refused'; message: string }

/** A report of the page about the file; undefined for any other message. */
export function fileMessage(message: unknown): FileMessage | undefined {
  if (typeof message !== 'object' || message === null) {
    return undefined
  }
  const item = message as Record<string, unknown>
  if (item.type === 'opened' && typeof item.name === 'string') {
    return { type: 'opened', name: item.name }
  }
  if (item.type === 'refused' && typeof item.message === 'string') {
    return { type: 'refused', message: item.message }
  }
  return undefined
}

/**
 * The page's script: it reads the file from the page, mounts the inspector on
 * it read-only, follows the editor's theme kind (`data-vscode-theme-kind` or
 * the `vscode-*` classes of the body) and posts `open` for a source frame.
 * code.visualstudio.com/api/extension-guides/webview#theming-webview-content
 */
export const sessionPanelScript = (): string => `(function () {
  var vscode = acquireVsCodeApi();
  var kinds = ${scriptJson(THEME_KINDS)};
  var schemes = {
    'vscode-high-contrast-light': 'high-contrast-light',
    'vscode-high-contrast': 'high-contrast',
    'vscode-dark': 'dark',
    'vscode-light': 'light'
  };
  function scheme() {
    var body = document.body;
    var named = body.getAttribute('data-vscode-theme-kind');
    if (kinds.indexOf(named) >= 0) return schemes[named];
    for (var i = 0; i < kinds.length; i++) {
      if (body.classList.contains(kinds[i])) return schemes[kinds[i]];
    }
    return 'dark';
  }
  var listeners = [];
  var last = scheme();
  new MutationObserver(function () {
    var next = scheme();
    if (next === last) return;
    last = next;
    listeners.slice().forEach(function (listener) { listener(next); });
  }).observe(document.body, { attributes: true, attributeFilter: ['class', 'data-vscode-theme-kind'] });
  var state = vscode.getState() || {};
  var root = document.getElementById('wear-root');
  var result = WearDevtools.parseSessionFile(JSON.parse(document.getElementById('wear-session').textContent));
  if (!result.ok) {
    root.textContent = result.message;
    vscode.postMessage({ type: 'refused', message: result.message });
    return;
  }
  vscode.postMessage({ type: 'opened', name: result.file.name });
  WearDevtools.mountDevtools(root, {
    connect: function () { return { send: function () {}, disconnect: function () {} }; },
    storage: {
      get: function (key) { return typeof state[key] === 'string' ? state[key] : null; },
      set: function (key, value) { state[key] = value; vscode.setState(state); }
    },
    colorScheme: last,
    onColorSchemeChange: function (listener) {
      listeners.push(listener);
      return function () { listeners = listeners.filter(function (item) { return item !== listener; }); };
    },
    openInEditor: function (file, line, column) {
      vscode.postMessage({ type: 'open', file: file, line: line, column: column });
    }
  }, { file: result.file });
})();`

export interface SessionPanelPage {
  /** The text of the session file, as read from the disk. */
  text: string
  /** The webview URIs of the inspector's script and stylesheet. */
  scriptUri: string
  styleUri: string
  /** `webview.cspSource`. */
  cspSource: string
  nonce: string
}

/** The page of the panel: the inspector with the session file in it. */
export const sessionPanelHtml = (page: SessionPanelPage): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(sessionPanelCsp(page.cspSource, page.nonce))}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wear.js Session</title>
<link rel="stylesheet" href="${escapeHtml(page.styleUri)}">
<style>html, body { height: 100%; margin: 0; padding: 0; } #wear-root { height: 100%; }</style>
</head>
<body>
<div id="wear-root"></div>
<script type="application/json" id="wear-session">${scriptJson(page.text)}</script>
<script src="${escapeHtml(page.scriptUri)}"></script>
<script nonce="${escapeAttribute(page.nonce)}">${sessionPanelScript()}</script>
</body>
</html>
`

/**
 * Where a frame the page asks to open is: a file inside the project, with a
 * 0-based line and column for the editor. Undefined for a message of another
 * shape and for a path outside the project, because the file the session came
 * from may have been written anywhere.
 */
export function editorTarget(
  projectDir: string,
  message: unknown,
): { file: string; line: number; column: number } | undefined {
  if (typeof message !== 'object' || message === null) {
    return undefined
  }
  const item = message as Partial<OpenMessage>
  if (
    item.type !== 'open' ||
    typeof item.file !== 'string' ||
    item.file === '' ||
    typeof item.line !== 'number' ||
    !Number.isInteger(item.line) ||
    item.line < 1 ||
    (item.column !== undefined && (typeof item.column !== 'number' || item.column < 1))
  ) {
    return undefined
  }
  const root = path.resolve(projectDir)
  const file = path.resolve(root, item.file)
  if (!file.startsWith(root + path.sep)) {
    return undefined
  }
  return {
    file,
    line: item.line - 1,
    column: item.column === undefined ? 0 : Math.floor(item.column) - 1,
  }
}
