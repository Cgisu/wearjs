/**
 * Code shrinking of the release and measure builds of the Wear OS app (R8,
 * developer.android.com/build/shrink-code): the keep rules the generator
 * writes to `app/proguard-rules.pro`. R8 follows references it can see in
 * bytecode; each rule below names something that is reached only through a
 * string or a reflective lookup. Other classes follow R8's defaults and the
 * rules the libraries carry.
 */

/** Relative path of the rules file of the app module. */
export const SHRINK_RULES_PATH = 'app/proguard-rules.pro'
