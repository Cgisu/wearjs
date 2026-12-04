// Extension pages keep the Manifest V3 default policy `script-src 'self'`
// (developer.chrome.com/docs/extensions/reference/manifest/content-security-policy),
// so these pages load every script and style from a file and carry no inline code.

export const DEVTOOLS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>wear.js</title>
</head>
<body>
<script src="devtools-page.js"></script>
</body>
</html>
`

/** The guide page the empty panel links to, in the repository until the docs site exists. */
export const GUIDE_PATH = 'docs/guide/developer-tools.md'

/**
 * The web address of the guide, from the `repository.url` of package.json
 * (`git+https://github.com/<owner>/<repo>.git`). Only an HTTPS GitHub
 * repository gives one; anything else gives `undefined`.
 */
export const guideUrl = (repositoryUrl: unknown): string | undefined => {
  if (typeof repositoryUrl !== 'string') {
    return undefined
  }
  const match = /^(?:git\+)?https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
    repositoryUrl,
  )
  return match
    ? `https://github.com/${match[1]}/${match[2]}/blob/main/${GUIDE_PATH}#chrome-extension`
    : undefined
}

const escapeAttribute = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The panel page. The empty state says what to do and links to the guide when there is a URL. */
export const panelHtml = (guide?: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wear.js</title>
<link rel="stylesheet" href="inspector.css">
<link rel="stylesheet" href="panel.css">
</head>
<body>
<div id="wear-note" role="status" hidden></div>
<div id="wear-targets" hidden>
<label for="wear-target">Target</label>
<select id="wear-target"></select>
</div>
<div id="wear-empty" role="status">
<p class="wear-empty-title">No wear.js app on this page.</p>
<p>Open a page served by <code>wear dev</code>.${
  guide === undefined
    ? ''
    : ` <a href="${escapeAttribute(guide)}" target="_blank" rel="noopener noreferrer">Read the developer tools guide</a>`
}</p>
<p><button id="wear-open" type="button">Open a session file</button></p>
</div>
<div id="wear-root" hidden></div>
<script src="inspector.js"></script>
<script src="panel.js"></script>
</body>
</html>
`

// The panel follows the DevTools theme: `panel.ts` sets `data-scheme` on the
// root element. Sizes follow DevTools: 12 px text, system font.
export const PANEL_CSS = `:root {
  --wp-bg: #ffffff; --wp-fg: #1f1f1f; --wp-muted: #474747; --wp-link: #0b57d0;
  --wp-note-bg: #fef7e0; --wp-note-fg: #5c3c00; --wp-code-bg: #f1f3f4;
  --wp-bar-bg: #f1f3f4; --wp-border: #d3d3d3;
  color-scheme: light;
}
:root[data-scheme='dark'] {
  --wp-bg: #282828; --wp-fg: #e3e3e3; --wp-muted: #c7c7c7; --wp-link: #a8c7fa;
  --wp-note-bg: #4a3a00; --wp-note-fg: #ffe8a3; --wp-code-bg: #3c3c3c;
  --wp-bar-bg: #333333; --wp-border: #4a4a4a;
  color-scheme: dark;
}
html, body { height: 100%; margin: 0; }
body { display: flex; flex-direction: column; background: var(--wp-bg); color: var(--wp-fg); font: 12px/1.5 system-ui, sans-serif; }
#wear-note { padding: 6px 12px; background: var(--wp-note-bg); color: var(--wp-note-fg); }
#wear-empty { padding: 20px 16px; max-width: 46em; }
#wear-empty p { margin: 0 0 6px; color: var(--wp-muted); }
#wear-empty .wear-empty-title { color: var(--wp-fg); font-weight: 600; }
#wear-empty code { padding: 0 3px; border-radius: 3px; background: var(--wp-code-bg); font: 11px ui-monospace, Menlo, Consolas, monospace; }
#wear-empty a { color: var(--wp-link); }
#wear-empty a:focus-visible { outline: 2px solid var(--wp-link); outline-offset: 2px; }
#wear-targets { display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-bottom: 1px solid var(--wp-border); background: var(--wp-bar-bg); }
#wear-targets select, #wear-empty button { font: inherit; color: inherit; background: var(--wp-bg); border: 1px solid var(--wp-border); border-radius: 4px; padding: 2px 8px; }
#wear-empty button { cursor: pointer; }
#wear-targets select:focus-visible, #wear-empty button:focus-visible { outline: 2px solid var(--wp-link); outline-offset: 1px; }
#wear-root { flex: 1; min-height: 0; }
[hidden] { display: none !important; }
`
