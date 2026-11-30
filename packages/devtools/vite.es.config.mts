import { defineConfig, mergeConfig } from 'vite'
import { base } from './vite.shared.mts'

// Module builds for bundlers and node: Vue and the wear.js packages stay
// external, so `@wearjs/devtools/model` loads without Vue or a DOM.
export default defineConfig(
  mergeConfig(base(), {
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      lib: {
        entry: {
          devtools: 'src/ui/index.ts',
          model: 'src/model/index.ts',
          host: 'src/host.ts',
        },
        formats: ['es', 'cjs'],
        fileName: (format: string, entryName: string) =>
          `${entryName}.${format === 'es' ? 'mjs' : 'cjs'}`,
        cssFileName: 'devtools',
      },
      rollupOptions: {
        external: ['vue', /^@wearjs\//],
      },
    },
  }),
)
