/**
 * The rule for the `src` of an `image` node, shared by the validator, the
 * generated shells, `wear sync` and the dev server.
 *
 * Nothing here may be imported from `index.ts`: apps bundle the main barrel
 * without tree shaking.
 */

/**
 * The rule every `image` `src` must satisfy, as a regular expression source
 * with no flags, so it reads the same in JavaScript, Java and ICU (Swift):
 * `assets/` followed by one or more path segments that start with a letter
 * or digit and continue with letters, digits, `.`, `_` and `-`, ending in
 * `.png`, `.jpg` or `.jpeg` in any letter case. A segment cannot start with
 * a dot, an underscore or a hyphen: that rules out `.` and `..`, and it
 * keeps out names the Android packaging tools leave out of an APK
 * (dot-prefixed files and underscore-prefixed folders). There is no way to
 * write an absolute path, a backslash, a percent escape or a URL.
 * Match the whole string: `$` also matches before a trailing newline in Java
 * and ICU, so those callers compare the match range to the full input.
 */
export const IMAGE_SRC_PATTERN =
  '^assets(?:/[A-Za-z0-9][A-Za-z0-9._-]*)+\\.(?:[pP][nN][gG]|[jJ][pP][eE]?[gG])$'
