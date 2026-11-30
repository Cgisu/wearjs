import { createStore } from '@wearjs/wearx'
import { Storage } from '@wearjs/plugin-storage'

const KEY = 'workouts.done'

export const log = createStore({
  name: 'log',
  state: { done: [] },
  computed: {
    count: state => state.done.length,
  },
  actions: {
    finish(set, id) {
      set(state => ({ done: [...state.done, id] }))
    },
    replace(set, done) {
      set({ done })
    },
  },
})

// Keep storage in step with the store.
log.whenever(
  state => state.done,
  done => {
    Storage.set({ key: KEY, value: JSON.stringify(done) }).catch(error => {
      console.error('save failed:', error.message)
    })
  },
)

// Load what an earlier session saved.
export async function restore() {
  try {
    const { value } = await Storage.get({ key: KEY })
    if (value) {
      log.actions.replace(JSON.parse(value))
    }
  } catch (error) {
    console.error('restore failed:', error.message)
  }
}
