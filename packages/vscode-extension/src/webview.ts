/** HTML for the preview panel. Pure functions: the panel only assigns the result. */
import { randomBytes } from 'crypto'

export const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** For an attribute value in double quotes (the policy contains single quotes, which stay as written). */
const escapeAttribute = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The policy of the preview page. It loads nothing but the one frame and runs
 * one inline script, allowed by its nonce; `style-src 'unsafe-inline'` is for
 * the stylesheet in the page itself. Webview content security policy:
 * code.visualstudio.com/api/extension-guides/webview#content-security-policy
 */
export const previewCsp = (frameOrigin: string, nonce: string): string =>
  `default-src 'none'; frame-src ${frameOrigin}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'`

/** A fresh nonce for the script of one page. */
export const createNonce = (): string => randomBytes(18).toString('base64')

/** `type` of the message that carries the editor's theme to the framed page. */
export const HOST_THEME_MESSAGE = 'wear-host-theme'

/** Theme kinds the webview carries on its body, high contrast light first (it also has the dark class). */
export const THEME_KINDS = [
  'vscode-high-contrast-light',
  'vscode-high-contrast',
  'vscode-dark',
  'vscode-light',
] as const

/** `type` of the message that tells the framed page the editor saves its files. */
export const HOST_FILES_MESSAGE = 'wear-host-files'
/** `type` of the framed page's request to save a file: `{ type, id, name, text }`. */
export const SAVE_FILE_MESSAGE = 'wear-save-file'
/** `type` of the extension's message that it took a request: `{ type, id }`. */
export const SAVE_FILE_ACCEPTED_MESSAGE = 'wear-save-file-accepted'
/** `type` of the extension's answer to a request: `{ type, id, saved, message }`. */
export const SAVE_FILE_RESULT_MESSAGE = 'wear-save-file-result'

/** Limits of a request the panel relays: the length of its id, its name and its text. */
export const SAVE_LIMITS = { id: 64, name: 512, text: 32 * 1024 * 1024 } as const

/**
 * The page's only script. It reads the editor's theme kind from the body of
 * the webview (`data-vscode-theme-kind`, or the `vscode-*` classes) and posts
 * it to the framed dev page when the frame loads and whenever the editor
 * changes it, addressed to the frame's origin only.
 * code.visualstudio.com/api/extension-guides/webview#theming-webview-content
 *
 * When the frame loads it also tells the page that the editor saves files,
 * and it relays the page's save requests to the extension: only a message
 * whose origin is the frame's origin and whose source is the frame's window,
 * with the shape of a request within `SAVE_LIMITS`. The extension's
 * acceptance and answer come from the webview's host, on the webview's own
 * origin, and go to the frame, addressed to its origin. The editor replaces
 * `window.parent` in webview content with the content's own window, so the
 * host's window cannot be named: a message counts as the host's when its
 * origin is the webview's own and its source is not the frame.
 * code.visualstudio.com/api/extension-guides/webview#passing-messages-from-a-webview-to-an-extension
 */
export const panelScript = (frameOrigin: string): string => {
  const literal = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')
  return `(function () {
  var frame = document.getElementById('wear-frame');
  var origin = ${literal(frameOrigin)};
  var kinds = ${literal(THEME_KINDS)};
  var limits = ${literal(SAVE_LIMITS)};
  var editor = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  var last = null;
  function kind() {
    var body = document.body;
    var named = body.getAttribute('data-vscode-theme-kind');
    if (kinds.indexOf(named) >= 0) return named;
    for (var i = 0; i < kinds.length; i++) {
      if (body.classList.contains(kinds[i])) return kinds[i];
    }
    return null;
  }
  function post(always) {
    var theme = kind();
    if (!theme || !frame || !frame.contentWindow || (!always && theme === last)) return;
    last = theme;
    frame.contentWindow.postMessage({ type: ${literal(HOST_THEME_MESSAGE)}, theme: theme }, origin);
  }
  function toFrame(message) {
    if (frame && frame.contentWindow) frame.contentWindow.postMessage(message, origin);
  }
  function offerFiles() {
    if (editor) toFrame({ type: ${literal(HOST_FILES_MESSAGE)}, save: true });
  }
  function shortText(value, limit) {
    return typeof value === 'string' && value.length <= limit;
  }
  if (frame) frame.addEventListener('load', function () { post(true); offerFiles(); });
  new MutationObserver(function () { post(false); }).observe(document.body, {
    attributes: true,
    attributeFilter: ['class', 'data-vscode-theme-kind']
  });
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!editor || !data || typeof data !== 'object') return;
    if (frame && event.source === frame.contentWindow && event.origin === origin) {
      if (data.type !== ${literal(SAVE_FILE_MESSAGE)} || !shortText(data.id, limits.id) || data.id === '') return;
      if (shortText(data.name, limits.name) && shortText(data.text, limits.text)) {
        editor.postMessage({ type: data.type, id: data.id, name: data.name, text: data.text });
      } else {
        toFrame({ type: ${literal(SAVE_FILE_RESULT_MESSAGE)}, id: data.id, saved: false, message: 'Not saved: the editor takes a session file of at most 32 MB with a name of at most 512 characters.' });
      }
      return;
    }
    if (!event.source || (frame && event.source === frame.contentWindow) || event.origin !== window.location.origin) return;
    if ((data.type === ${literal(SAVE_FILE_ACCEPTED_MESSAGE)} || data.type === ${literal(SAVE_FILE_RESULT_MESSAGE)}) && shortText(data.id, limits.id)) {
      toFrame(data.type === ${literal(SAVE_FILE_ACCEPTED_MESSAGE)}
        ? { type: data.type, id: data.id }
        : { type: data.type, id: data.id, saved: data.saved === true, message: typeof data.message === 'string' ? data.message : '' });
    }
  });
})();`
}

const STYLE = `html, body { height: 100%; margin: 0; padding: 0; }
body { background: #0d1117; }
iframe { border: 0; width: 100%; height: 100%; display: block; }
.message { box-sizing: border-box; padding: 16px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); min-height: 100%; }
pre { white-space: pre-wrap; font-family: var(--vscode-editor-font-family); }`

const page = (csp: string, body: string, script = ''): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wear.js Preview</title>
<style>${STYLE}</style>
</head>
<body>
${body}
${script}</body>
</html>
`

/**
 * The page that frames the dev server. `frameUrl` is the (already forwarded)
 * embed URL; its script relays the editor's theme to the frame and the
 * frame's save requests to the extension (`panelScript`).
 */
export const previewHtml = (frameUrl: string, nonce: string = createNonce()): string => {
  const origin = new URL(frameUrl).origin
  return page(
    previewCsp(origin, nonce),
    `<iframe id="wear-frame" src="${escapeHtml(frameUrl)}" title="wear.js preview"></iframe>`,
    `<script nonce="${escapeAttribute(nonce)}">${panelScript(origin)}</script>\n`,
  )
}

const messagePage = (heading: string, detail: string, lines: readonly string[]): string =>
  page(
    "default-src 'none'; style-src 'unsafe-inline'",
    `<div class="message"><h3>${escapeHtml(heading)}</h3><p>${escapeHtml(detail)}</p>${
      lines.length > 0 ? `<pre>${escapeHtml(lines.join('\n'))}</pre>` : ''
    }</div>`,
  )

export const startingHtml = (project: string): string =>
  messagePage('Starting the preview', `Running wear dev in ${project}.`, [])

/** Shown when the server exits or never starts; `lines` are the last lines of its output. */
export const failureHtml = (detail: string, lines: readonly string[]): string =>
  messagePage('The preview is not running', detail, lines)
