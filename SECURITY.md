# Security Policy

## Supported versions

Only the latest minor release line receives security fixes.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's
private vulnerability reporting on this repository
(Security → Report a vulnerability). You will receive an acknowledgment
within 72 hours and a status update within 14 days.

Notes for researchers:

- The watchOS shell executes only JavaScript bundled with the app; there is
  no downloaded-code path in v0.1 by design.
- Scripts have no access to host-language APIs: the Wear OS engine runs in
  a safe scope, evaluations are time-limited on both platforms, and the
  watchOS engine heap is capped.
- `fetch` is subject to a network policy enforced natively: HTTPS only in
  release builds, with an optional host allow list (`network.allow` in
  `wear.config.json`). Redirect targets are not yet checked against the list.
- The vendored QuickJS version and checksum are recorded in
  `packages/cli/assets/quickjs/PROVENANCE.md`; engine CVEs are addressed by
  vendoring a patched release.
