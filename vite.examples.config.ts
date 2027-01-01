// Static build of the examples (GitHub Pages). `npm run dev` uses vite.config.ts instead.
import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: path('./examples'),
  // relative URLs, so that the site works under any path (Pages serves it under /<repository>/)
  base: './',
  resolve: {alias: {spv: path('./src'), 'shape-pipe-viewer': path('./src')}},
  build: {
    outDir: path('./dist-examples'),
    emptyOutDir: true,
    // sample files stay files: the format examples tell them apart by their names
    assetsInlineLimit: 0,
    rollupOptions: {input: [path('./examples/index.html'), path('./examples/viewer.html')]},
  },
});
