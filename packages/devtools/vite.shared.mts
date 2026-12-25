import vue from '@vitejs/plugin-vue'
import type { Plugin, UserConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { NOTICES_FILE, checkNotices } from '../../scripts/third-party'

/** Stops a build that bundles a package without its notice. */
const notices = (): Plugin => ({
  name: 'wear-notices',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== 'chunk') continue
      checkNotices(
        file.fileName,
        Object.keys(file.modules),
        fileURLToPath(new URL(NOTICES_FILE, import.meta.url)),
      )
    }
  },
})

/** Vue as a production build: no options API, no devtools hooks, no hydration diagnostics. */
export const base = (): UserConfig => ({
  plugins: [vue(), notices()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
})
