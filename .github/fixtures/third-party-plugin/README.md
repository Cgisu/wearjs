# Third-party plugin fixture

A plugin package outside the built-in table, in the form a plugin author
publishes: `wear-plugin.json`, one Swift and one Kotlin handler under
`native/`, one permission (`android.permission.WAKE_LOCK`) and one library
(`androidx.collection:collection`). CI installs it into a project made by
`wear init`, turns it on with

```json
{ "plugins": { "wear-plugin-echo": { "enabled": true } } }
```

and builds the generated shells, so the path for such packages is compiled
on each platform. The sync writes `wear-plugins.lock.json` into the project,
which lists the plugin's one permission, its one library and the SHA-256 of
its two sources. `Echo.say({ text })` answers `{ text }`.
