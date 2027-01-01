import {defineConfig} from 'vitest/config';
import {globSync, readFileSync} from 'node:fs';
import {Agent} from 'node:https';
import {fileURLToPath} from 'node:url';
import ogcApiMock from './examples/ogcapi-mock';

const src = fileURLToPath(new URL('./src', import.meta.url));
// re-uses the TLS connections to S3: saves a handshake (~0.3 s from Europe) per proxied tile request
const agent = new Agent({keepAlive: true, maxSockets: 16});

export default defineConfig({
  root: '.',
  plugins: [
    ogcApiMock(),
    {
      // the own license and the licenses of copied code have to go along with the built library
      name: 'licenses',
      apply: 'build',
      generateBundle() {
        for (const fileName of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
          this.emitFile({type: 'asset', fileName, source: readFileSync(fileName, 'utf8')});
        }
      },
    },
  ],
  resolve: {alias: {spv: src, 'shape-pipe-viewer': src}},
  server: {
    open: '/examples/index.html',
    // the public elevation buckets send no CORS headers → proxied for the examples
    proxy: {
      '/proxy/dem': {target: 'https://s3.amazonaws.com', changeOrigin: true, agent, rewrite: (p: string) => p.replace(/^\/proxy\/dem/, '/elevation-tiles-prod/geotiff')},
      '/proxy/copdem': {target: 'https://copernicus-dem-30m.s3.amazonaws.com', changeOrigin: true, agent, rewrite: (p: string) => p.replace(/^\/proxy\/copdem/, '')},
    },
  },
  build: {
    // every source file is an entry and stays its own module, so that `shape-pipe-viewer/layer/Tile` works
    lib: {entry: globSync('src/**/*.ts'), formats: ['es']},
    rollupOptions: {
      external: ['three', /^three\//, 'geotiff', 'proj4', 'pbf', '@mapbox/vector-tile', 'pmtiles', 'hyparquet', 'hyparquet-compressors', 'web-ifc', /^web-ifc\//, /^3d-tiles-renderer/],
      output: {preserveModules: true, preserveModulesRoot: 'src', entryFileNames: '[name].js'},
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
