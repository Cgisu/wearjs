# Chrome extension

`packages/chrome-extension` shows [the inspector](developer-tools.md#the-inspector) of `wear dev` as a `wear.js` panel in Chrome's DevTools, for any tab whose page exposes the developer-tools hook (`globalThis.__WEAR_DEVTOOLS__`), such as a `wear dev` page. It is private and not published to npm; load it from source.

```sh
pnpm install
pnpm build
```

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose Load unpacked and select `packages/chrome-extension/dist`.
3. Open a page with a wear.js app (for example `wear dev`), open DevTools, and choose the `wear.js` panel.

The extension is Manifest V3 and requests no permissions, content scripts, or background worker. It reads the inspected tab only through DevTools, and only while DevTools is open. On a `wear dev` page the panel does what the page's inspector does:

- **Source positions and the editor.** An error's frames are mapped to your source files and a project frame opens the editor, as in [Source positions and the editor](developer-tools.md#source-positions-and-the-editor). The panel asks the page, and the page asks its dev server, so the extension makes no request of its own. On a page without a dev server the frames keep the text the engine printed, and a click on a frame says "This page cannot open files in an editor. Open the panel on a page served by wear dev."
- **Device sessions.** While the page lists device sessions, a Target selector above the panel lists them too, with their platform and status. Choosing one points the panel at that session through the page's relay routes: its events, its commands, and its frames, mapped through the script the session runs. The panel and the page choose their targets separately; highlighting and picking work while both show the same one. When the session ends, the panel returns to the copy on this computer and says so.
- **Session files.** Save and Open as on the page ([Session files](developer-tools.md#session-files)); the panel's page also offers Open a session file while the tab has no app.

Highlighting and picking work when the tab is a `wear dev` page. The panel follows the DevTools theme, also when it changes while the panel is open. On a page without a wear.js app it says "No wear.js app on this page. Open a page served by wear dev." with a link to this guide, and it comes back to that text about three seconds after the tab navigates to such a page. The build output, the store listing and how the panel works are in [DEVELOPMENT.md](../../packages/chrome-extension/DEVELOPMENT.md).
