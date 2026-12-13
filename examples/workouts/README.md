# Workouts

A small workout tracker: a home screen that lists workouts, a detail screen that receives the chosen workout as a route parameter, a wearx store that counts finished workouts, storage that keeps the list between launches, a haptic when a workout is finished, and a theme.

[The tutorial](../../docs/guide/tutorial.md) builds it step by step; a test checks that the last step is identical to the files here.

## Files

| File               | Role                                                          |
| ------------------ | ------------------------------------------------------------- |
| `app/app.js`       | The app: screens, navigation, and the haptic                  |
| `app/store.js`     | The wearx store and its storage                               |
| `app/workouts.js`  | The workout list and the daily goal                           |
| `app/theme.js`     | The semantic colors                                           |
| `wear.config.json` | The project configuration                                     |
| `package.json`     | Dependencies, named as a project outside the repository would |

## Run it

In a copy of this folder outside the repository, `npm install` installs the published packages. Inside the repository the example is checked by `npx vitest run --project docs`, which bundles it with the same steps `wear sync` runs. In a project that has the packages installed:

```sh
npx wear dev
```
