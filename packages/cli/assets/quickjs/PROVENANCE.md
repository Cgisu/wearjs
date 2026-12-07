# Vendored QuickJS

- Upstream: https://bellard.org/quickjs/ (MIT license, see LICENSE)
- Release: quickjs-2026-06-04
- Archive: https://bellard.org/quickjs/quickjs-2026-06-04.tar.xz
- Archive sha256: `b376e839b322978313d929fd20663b11ba58b75df5a46c126dd19ea2fa70ad2a`
  (computed from the downloaded archive; upstream publishes no checksums)
- Files: the engine subset needed for embedding (quickjs, cutils, dtoa,
  libregexp, libunicode and their headers), copied unmodified.
  `quickjs-libc` is intentionally excluded — the watchOS shell provides its
  own host functions.
- Compile flags used by generated projects:
  `-DCONFIG_VERSION='"<contents of VERSION>"' -D_GNU_SOURCE`. The bignum
  extensions and `libbf` were removed upstream in the 2025-04-26 release,
  so `CONFIG_BIGNUM` is no longer set.

Known report of the undefined-behaviour sanitizer, in the release as
published and left as released: `quickjs.c:35432`, "left shift of 168 by 24
places cannot be represented in type 'int'", once per process. The `M4` macro
(line 33762) shifts its fourth opcode, an `int`, left by 24 bits, and
`resolve_labels` uses it in the simplification of `typeof` tests.

These files are copied verbatim into generated watchOS projects under
`Vendor/quickjs/` by `wear add watchos` and `wear sync`. The project compiles
`quickjs.c` through the shell's `Sources/WearQuickJS.c`
(`packages/cli/native/watchos/Sources/`), which includes it and adds two
functions: one reads the engine's promise job queue, and one creates the
runtime with an allocator that wraps the vendored default one and notes a
refused allocation. A release that changes the queue or the default allocator
fails to compile there. Update by replacing the whole directory
from a newer upstream release, recording its checksum here, and re-running
the compile check and the on-device tests.
