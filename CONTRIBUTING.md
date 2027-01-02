# Contributing to wear.js

## Setup

```sh
git clone https://github.com/Cgisu/wearjs.git
cd wearjs
pnpm install
pnpm test
```

Node 22.12+ and pnpm 10+ required. `wear doctor` (from
`packages/cli/bin/wear.js`) shows which watch toolchains you have.

## Repository layout

- `packages/core` — runtime (platform detection, plugin registry, bridge)
- `packages/ui` — Glance DSL; `src/schema/` is the render-tree contract the
  native renderers implement. Schema changes require: schema + DSL builder +
  golden fixture + every shell renderer + docs, in one commit.
- `packages/cli` — the `wear` command and shell generators
  (`src/platforms/`); the shells' Swift, Kotlin, C and JavaScript sources are
  real files under `native/` (see its README); QuickJS is vendored under
  `assets/quickjs` (see PROVENANCE.md)
- `packages/plugins/*` — cross-platform plugin packages (bridge-first; the
  README method table is the native handler spec). Each carries its native
  half under `native/` and `wear-plugin.json`, the descriptor of what it adds
  to a project; after changing a descriptor, run `pnpm reference`

## Workflow

1. Branch from `main`: `feat/…`, `fix/…`, `docs/…`.
2. Change + tests in the same commit (`*.spec.ts` beside sources).
3. Before pushing: `pnpm lint && pnpm format:check && pnpm test && pnpm build`.
   After a change to a package manifest or to how a package builds, also run
   `pnpm check:packages`: it packs every published package and checks each
   tarball with publint and are-the-types-wrong.
   `pnpm knip` reports unused and unlisted dependencies and files that
   nothing reaches; `knip.jsonc` names the entry points that no import shows.
4. Shell template changes must be re-verified: regenerate a project with the
   CLI and compile it (on macOS: C objects + `swiftc -typecheck` against the
   watchOS SDK; the Wear OS project builds in CI).

## Commit conventions

[Conventional Commits](https://www.conventionalcommits.org): `feat:`,
`fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:` — scoped by
package (`feat(ui): …`, `fix(cli): …`, `feat(plugin-haptics): …`).

## Platform behavior is documented behavior

Cite vendor documentation for platform changes:

- Apple watchOS — https://developer.apple.com/documentation/watchos-apps
- Wear OS — https://developer.android.com/training/wearables
- Huawei wearables — https://developer.huawei.com/consumer

## Releases

Packages version together. Publishing runs in GitHub Actions on `v*` tags
(`.github/workflows/release.yml`). Each package names that workflow as its
trusted publisher on npmjs.com, with the right to publish and to change
dist-tags, so the repository holds no npm token. npm accepts that
setting only for a package that exists, so the first version of a new package is
published by hand. The release workflow first runs every job of
the CI workflow on the tagged commit and publishes only when all of them pass. Before publishing,
`node scripts/release-tag.mjs <tag>` checks that every publishable package's
version is the tag without its `v` and derives the npm dist-tags: `latest`
for a version without a prerelease part (`v1.2.0`), and `next` for a
prerelease, with its label as a second tag. The label must be `alpha`,
`beta`, `rc` or `next`, optionally followed by a number (`v0.2.0-alpha.1`
publishes under `next` and is tagged `alpha`). Any other tag fails the
release, and so does a prerelease that the VS Code extension has no version for:
its package script takes `alpha.N`, `beta.N` and `rc.N` of a version that ends
in `.0`. While no version without a prerelease part exists, `latest` follows
the newest prerelease; a version without one moves `next` as well, unless a
newer prerelease has it (`scripts/latest-tag.mjs`). Update CHANGELOG.md (Keep a
Changelog) with every release: its section for the version becomes the text of
the release's page on GitHub (`scripts/release-notes.mjs`), which also carries
the packaged VS Code extension. A tag whose version has no section publishes
nothing.

A version without a prerelease part also puts the documentation site online
(`.github/workflows/site.yml`, GitHub Pages at https://wearjs.dev). The
workflow can be started by hand, for a correction between two releases or for
a first deployment. The repository's Pages settings need the source "GitHub
Actions" and the domain. GitHub protects the `github-pages` environment when it
creates it, so its rules (Settings, Environments) must allow the tags `v*`.
