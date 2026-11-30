/** HTML for the preview panel. Pure functions: the panel only assigns the result. */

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
 * The policy of every page of the panel. The document needs no script and
 * loads nothing but the one frame; `style-src 'unsafe-inline'` is for the
 * stylesheet in the page itself. Webview content security policy:
 * code.visualstudio.com/api/extension-guides/webview#content-security-policy
 */
export const previewCsp = (frameOrigin: string): string =>
  `default-src 'none'; frame-src ${frameOrigin}; style-src 'unsafe-inline'`

const STYLE = `html, body { height: 100%; margin: 0; padding: 0; }
body { background: #0d1117; }
iframe { border: 0; width: 100%; height: 100%; display: block; }
.message { box-sizing: border-box; padding: 16px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); min-height: 100%; }
pre { white-space: pre-wrap; font-family: var(--vscode-editor-font-family); }`

const page = (csp: string, body: string): string => `<!doctype html>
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
</body>
</html>
`

/** The page that frames the dev server. `frameUrl` is the (already forwarded) embed URL. */
export const previewHtml = (frameUrl: string): string => {
  const origin = new URL(frameUrl).origin
  return page(
    previewCsp(origin),
    `<iframe src="${escapeHtml(frameUrl)}" title="wear.js preview"></iframe>`,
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
