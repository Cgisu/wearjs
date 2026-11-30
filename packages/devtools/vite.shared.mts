import vue from '@vitejs/plugin-vue'
import type { UserConfig } from 'vite'

/** Vue as a production build: no options API, no devtools hooks, no hydration diagnostics. */
export const base = (): UserConfig => ({
  plugins: [vue()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
})
