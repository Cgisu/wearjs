/**
 * Code shrinking of the release and measure builds of the Wear OS app (R8,
 * developer.android.com/build/shrink-code): the keep rules the generator
 * writes to `app/proguard-rules.pro`. R8 follows references it can see in
 * bytecode; each rule below names something that is reached only through a
 * string or a reflective lookup. Other classes follow R8's defaults and the
 * rules the libraries carry.
 */

import type { EngineName } from '../engine-facts'
import { quickjsShrinkRules } from './wearos-quickjs'

/** Relative path of the rules file of the app module. */
export const SHRINK_RULES_PATH = 'app/proguard-rules.pro'

/** The classes Rhino defines when a script first uses their global name. */
const LAZY_CLASSES = [
  'regexp.NativeRegExp',
  'NativeContinuation',
  'typedarrays.NativeArrayBuffer',
  'typedarrays.NativeDataView',
  'typedarrays.NativeFloat32Array',
  'typedarrays.NativeFloat64Array',
  'typedarrays.NativeInt16Array',
  'typedarrays.NativeInt32Array',
  'typedarrays.NativeInt8Array',
  'typedarrays.NativeUint16Array',
  'typedarrays.NativeUint32Array',
  'typedarrays.NativeUint8Array',
  'typedarrays.NativeUint8ClampedArray',
]

/** The text of `app/proguard-rules.pro` for the project's engine. */
export const shrinkRules = (engine: EngineName = 'rhino'): string =>
  engine === 'quickjs' ? quickjsShrinkRules : rhinoShrinkRules()

const rhinoShrinkRules = (): string =>
  `# Keep rules of the Rhino script engine. Rhino loads these classes by name
# (Kit.classOrNull and Class.newInstance), which R8 cannot follow, so each is
# named here with the members the lookup uses.

# Rhino compares the parameter types of a method it finds by reflection with
# classes it looks up by name (ScriptRuntime.ContextClass and the others), so
# these four keep their names.
-keepnames class org.mozilla.javascript.Context
-keepnames class org.mozilla.javascript.ContextFactory
-keepnames class org.mozilla.javascript.Function
-keepnames class org.mozilla.javascript.ScriptableObject

# The bridge to the thread-local context, instantiated by name.
-keep class org.mozilla.javascript.jdk18.VMBridge_jdk18 { <init>(); }

# The regular expression engine behind RegExp, String.match and String.replace.
-keep class org.mozilla.javascript.regexp.RegExpImpl { <init>(); }

# The interpreter that runs the script in interpreted mode.
-keep class org.mozilla.javascript.Interpreter { <init>(); }

# The script stack of an error (error.stack) is found in a Java stack trace by
# the name of the interpreter loop; without the name the stack is empty.
-keepclassmembers class org.mozilla.javascript.Interpreter { static java.lang.Object interpretLoop(org.mozilla.javascript.Context, org.mozilla.javascript.Interpreter$CallFrame, java.lang.Object); }

# Standard objects Rhino defines when a script first uses their name: it finds
# the class by its name and calls the static init method by reflection.
${LAZY_CLASSES.map(name => `-keep class org.mozilla.javascript.${name} { static void init(org.mozilla.javascript.Context, org.mozilla.javascript.Scriptable, boolean); }`).join('\n')}

# Rhino names classes of the desktop JDK that Android does not have.
-dontwarn java.beans.**
`
