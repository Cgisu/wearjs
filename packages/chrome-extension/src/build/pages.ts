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

export const PANEL_HTML = `<!doctype html>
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
<div id="wear-empty">
<p>No wear.js app on this page. Open a page served by <code>wear dev</code>, or a page that embeds a wear.js preview.</p>
</div>
<div id="wear-root" hidden></div>
<script src="inspector.js"></script>
<script src="panel.js"></script>
</body>
</html>
`

export const PANEL_CSS = `html, body { height: 100%; margin: 0; }
body { display: flex; flex-direction: column; font: 13px/1.5 system-ui, sans-serif; }
#wear-note { padding: 6px 12px; background: #5c4a00; color: #fff3c4; }
#wear-empty { padding: 24px 16px; max-width: 46em; }
#wear-empty p { margin: 0; }
#wear-root { flex: 1; min-height: 0; }
[hidden] { display: none !important; }
`
