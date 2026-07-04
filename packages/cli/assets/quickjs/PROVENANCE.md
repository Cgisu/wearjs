# Vendored QuickJS

- Upstream: https://bellard.org/quickjs/ (MIT license, see LICENSE)
- Release: quickjs-2024-01-13
- Archive sha256: `3c4bf8f895bfa54beb486c8d1218112771ecfc5ac3be1036851ef41568212e03`
- Files: the engine subset needed for embedding (quickjs, cutils, libregexp,
  libunicode, libbf and their headers). `quickjs-libc` is intentionally
  excluded — the watchOS shell provides its own host functions.
- Compile flags used by generated projects:
  `-DCONFIG_VERSION='"2024-01-13"' -DCONFIG_BIGNUM -D_GNU_SOURCE`
  (CONFIG_BIGNUM must be set for every file — quickjs.c and libbf.c
  disagree on bfdec symbols otherwise and the link fails)

These files are copied verbatim into generated watchOS projects under
`Vendor/quickjs/` by `wear add watchos`. Update by replacing the whole
directory from a newer upstream release and re-running the verify-watchos
compile check.
