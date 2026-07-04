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
- The vendored QuickJS version and checksum are recorded in
  `packages/cli/assets/quickjs/PROVENANCE.md`; engine CVEs are addressed by
  vendoring a patched release.
