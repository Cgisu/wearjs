<!-- Conventional title: feat(ui): …, fix(cli): …, docs: … -->

## What

<!-- What changes and why. Link the issue: Closes #123 -->

## Platforms affected

- [ ] Apple watchOS
- [ ] Wear OS
- [ ] None (tooling/docs)

## Render-tree schema

- [ ] No schema change
- [ ] Schema change — includes builder, golden fixture, BOTH renderers, and docs

## Verification

- [ ] Tests added/updated in the same commit (`pnpm test` green)
- [ ] `pnpm lint && pnpm format:check && pnpm build` pass
- [ ] Shell templates re-verified (regenerated project compiles) if touched
- [ ] Vendor documentation linked for platform behavior changes
