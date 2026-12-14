# wear.js for Chrome DevTools

The [wear.js](../../README.md) inspector as a panel in Chrome DevTools, for pages served by `wear dev`
and other pages that run a wear.js app.

The extension is not in the Chrome Web Store. Build it and load it unpacked:

```sh
pnpm install
pnpm build
```

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose **Load unpacked** and select `packages/chrome-extension/dist`.
3. Open a page with a wear.js app, open DevTools and choose the **wear.js** panel.

## Permissions

The extension requests no permissions and runs no content script or background worker. It reads the
inspected tab only while DevTools is open, and makes no network request of its own.

## Documentation

- [Chrome extension](../../docs/guide/developer-tools.md#chrome-extension)
- [DEVELOPMENT.md](DEVELOPMENT.md): build output, how the panel works, store listing

## License

MIT
