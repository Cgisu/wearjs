import { defineApp, WButton, WProgressRing, WScreen } from '@wearjs/ui'

const app = defineApp({
  state: { cups: 3 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Water',
        body: [
          WProgressRing({
            value: state.cups / 8,
            label: `${state.cups} of 8`,
            color: 'accent',
          }),
          WButton({
            label: 'Add a cup',
            onTap: () => set({ cups: (state.cups % 8) + 1 }),
          }),
        ],
      }),
  },
})

app.start()
