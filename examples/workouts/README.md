# Workouts

The app that the [tutorial](../../docs/guide/tutorial.md) builds: a list of workouts, a detail screen,
a store that counts finished workouts, saved between launches, and a theme.

## Run it

From a copy of this folder outside the repository:

```sh
npm install
npx wear dev
```

## Files

| File              | Role                                |
| ----------------- | ----------------------------------- |
| `app/app.js`      | Screens, navigation and the haptic  |
| `app/store.js`    | The store and its storage           |
| `app/workouts.js` | The list of workouts and daily goal |
| `app/theme.js`    | The colors                          |
