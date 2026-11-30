import { defineConfig, mergeConfig } from 'vite'
import { base } from './vite.shared.mts'

// One self-contained script for pages that cannot load modules: Vue and the
// schema are bundled in.
export default defineConfig(
  mergeConfig(base(), {
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      lib: {
        entry: 'src/ui/index.ts',
        name: 'WearDevtools',
        formats: ['iife'],
        fileName: () => 'devtools.js',
        cssFileName: 'devtools',
      },
    },
  }),
)
