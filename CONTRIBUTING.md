# Contributing to wear.js

## Setup

```sh
git clone https://github.com/cgisu/wearjs.git
cd wearjs
pnpm install
pnpm test
```

Node 20+ and pnpm 10+ required. `wear doctor` (from
`packages/cli/bin/wear.js`) shows which watch toolchains you have.

## Repository layout

- `packages/core` — runtime (platform detection, plugin registry, bridge)
- `packages/ui` — Glance DSL; `src/schema/` is the render-tree contract both
  native renderers implement. Schema changes require: schema + DSL builder +
  golden fixture + BOTH shell renderers + docs, in one commit.
- `packages/cli` — the `wear` command and shell generators
  (`src/platforms/`); the shells' Swift, Kotlin, C and JavaScript sources are
  real files under `native/` (see its README); QuickJS is vendored under
  `assets/quickjs` (see PROVENANCE.md)
- `packages/plugins/*` — cross-platform plugin packages (bridge-first; the
  README method table is the native handler spec)

## Workflow

1. Branch from `main`: `feat/…`, `fix/…`, `docs/…`.
2. Change + tests in the same commit (`*.spec.ts` beside sources).
3. Before pushing: `pnpm lint && pnpm format:check && pnpm test && pnpm build`.
   After a change that alters how `examples/tempo` looks, regenerate the
   README images with `pnpm readme:screenshots` (after `pnpm build`) and
   commit them with the change.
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

Packages version together. Publishing runs in CI on `v*` tags (requires the
`NPM_TOKEN` repository secret) after lint/format/test/build pass. Update
CHANGELOG.md (Keep a Changelog) with every release.
