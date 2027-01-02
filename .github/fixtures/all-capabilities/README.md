# All-capabilities fixture

`wear.config.json` turns on every capability, with the usage descriptions,
session texts and `network.allow` they need, and `app/widgets.ts` declares
the widgets of the `widgets` capability. CI copies the files into a project made by `wear init`, installs every built-in plugin package there (a
capability's native code comes from its package) and builds the generated
shells from it, so the code that each capability adds is compiled and
tested. `google-services.json`
belongs to a Firebase project that does not exist, and its key is not a key.
