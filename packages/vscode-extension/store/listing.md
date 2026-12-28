# Visual Studio Code Marketplace listing

The listing of the wear.js extension on the Visual Studio Code Marketplace
and on Open VSX, and the steps to publish it. The Marketplace builds the page
from `package.json` and `README.md`; the fenced blocks below are the values
those files carry, and `listing.spec.ts` checks that they match and stay
within the Marketplace limits.

## Identity

### Display name

`displayName`:

```text
wear.js
```

### Description

`description`:

```text
Build, preview, inspect and run wear.js smartwatch apps for Apple Watch and Wear OS from VS Code.
```

### Publisher

`publisher` is a placeholder until the id is chosen; an id cannot be changed
once created. The extension id is `<publisher>.wearjs-vscode`.

```text
publisher-id-not-chosen
```

The package keeps `"private": true`, the mark of an unpublished package in
this repository, until its first release.

## Categories

```text
Other
Snippets
```

`Snippets` covers the Glance component snippets. The rest (commands, views,
preview, diagnostics) has no closer category than `Other`.

## Keywords

At most 30. One per line:

```text
smartwatch
wearable
watch
watchos
apple-watch
wear-os
galaxy-watch
wear.js
swiftui
jetpack-compose
cross-platform
preview
inspector
devtools
snippets
json-schema
javascript
typescript
```

## Gallery banner

`galleryBanner`, the background of the page header behind the icon and the
name. A dark green from the wear.js palette; `theme` sets light text on it.

```text
#173226 dark
```

## Icon

`icon` is `dist/icon.png`: a 128 x 128 PNG (the Marketplace takes a PNG of at
least 128 x 128 and no SVG). The build draws it (`src/build/icon.ts`), so no
binary is tracked; the mark is the same as the Chrome extension's, which a
spec checks. `pnpm store:screenshots` copies it to
`e2e/.store/icons/vscode-icon-128.png` for review.

## README and images

The Marketplace page shows `README.md`. Images in it must use HTTPS URLs and
must not be SVG, so the screenshots need a public home first (the
documentation site, once its domain is chosen). `pnpm store:screenshots`
writes candidates to `e2e/.store/dev-page/light/` and `e2e/.store/dev-page/dark/`:
the `wear dev` page with the preview and the inspector, the same view the
preview panel shows in the editor. The walkthrough images in `media/` are
SVG, which the walkthrough itself allows; they are not README images.

## Pre-release channel

While wear.js is 0.x the extension goes out as a pre-release:

- `vsce publish --pre-release` needs `engines.vscode` of 1.63 or later;
  `^1.93.0` qualifies.
- The Marketplace takes `major.minor.patch` only: semver pre-release tags such
  as `-alpha.1` are not supported. Its publishing guide recommends an even
  minor for releases and an odd minor for pre-releases.
- The package script (`pnpm --filter wearjs-vscode package`) maps the
  workspace version in a staged copy of the manifest: a pre-release
  is written into the minor before its release, so that the release is the
  newer version, and marked as a pre-release. The patch is 1000 + N for
  `alpha.N`, 2000 + N for `beta.N` and 3000 + N for `rc.N`: `0.2.0-alpha.2`
  becomes `0.1.1002` and `1.0.0-rc.1` becomes `0.99.3001`. A workspace version
  without a pre-release tag is used as it is. The tracked `package.json` keeps the workspace version. The mapping can
  change before the first publication (see open decisions).

## Packaged file

`pnpm --filter wearjs-vscode package` builds the extension and writes
`dist/wearjs-vscode-<version>.vsix` with `@vscode/vsce package`, and
`--pre-release` for a mapped pre-release. vsce detects dependencies through
npm or yarn; the extension is bundled, so the script passes
`--no-dependencies` and nothing from `node_modules` is packaged. The same
file is to go to the Marketplace and to Open VSX. While `publisher` is the
placeholder, the script says that the file cannot be published.
`pnpm --filter wearjs-vscode test:editor --packaged` installs the file into
an editor profile of its own and runs the editor check against the
installed extension.

## Open VSX

The same `.vsix` goes to Open VSX for VSCodium and other editors that use it:

1. Sign in at open-vsx.org with the account that will own the namespace and
   create an access token.
2. Create the namespace once, with the same name as the Marketplace
   publisher: `npx ovsx create-namespace <publisher> -p <token>`.
3. Publish the packaged file:
   `npx ovsx publish dist/wearjs-vscode-<version>.vsix -p <token>`.

## Publishing through GitHub Actions

Publishing to the Marketplace with personal access tokens was retired on
1 December 2026. Releases go through Marketplace Trusted Publishing, which
exchanges the OpenID Connect token of a GitHub Actions job for a short-lived
Marketplace credential, so no publishing secret is stored. The workflow is
not part of the repository yet; adding it is a CI change. The steps:

1. Create the publisher on the Marketplace management page with the chosen
   id, and set `publisher` in `package.json` and in this file.
2. Push the repository to GitHub. In the publisher's settings, add a Trusted
   Publishing policy for it: the repository owner (the GitHub organization or
   user login), the repository and the workflow. For a private repository,
   run the workflow within 48 hours of creating the policy; the first
   successful token exchange activates the policy for good.
3. Add the workflow, run on a release tag. The publishing job has
   `permissions: id-token: write`. It installs with
   `pnpm install --frozen-lockfile`, runs `pnpm build`, packages with
   `pnpm --filter wearjs-vscode package` (the version mapped as above) and
   publishes with `npx @vscode/vsce publish --oidc`, with `--pre-release` and
   `--packagePath dist/wearjs-vscode-<version>.vsix`. The Marketplace
   credential lasts 15 minutes and each GitHub token can be exchanged once.
4. In the same workflow, publish the same file to Open VSX (`ovsx publish`
   above), with the Open VSX access token kept as an encrypted repository
   secret.

## Open decisions

| Decision          | Notes                                                                                                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publisher id      | Permanent once created. `package.json` holds `publisher-id-not-chosen` until then. Use the same name for the Open VSX namespace.                                                                                     |
| Published version | The Marketplace rejects `0.2.0-alpha.2`. The package script writes a pre-release into the minor before its release (`0.1.1002`) and takes a version without a tag as it is. Changeable before the first publication. |
| Screenshot home   | The documentation site, once its domain is chosen; until then the README has no images.                                                                                                                              |
| Categories        | `Other` and `Snippets` today; `Linters` would fit the diagnostics but they come from `wear doctor` and `wear sync --check`, not from a linter.                                                                       |
