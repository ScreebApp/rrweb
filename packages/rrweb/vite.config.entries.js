import { resolve } from 'path';
import config from '../../vite.config.default';

export default config(
  {
    // rrweb: 'src/index.ts',
    'rrweb-record': 'src/entries/record.ts',
  },
  'rrweb',
  {
    // Built after the main bundle, which empties dist.
    outputDir: 'dist/entries',
    plugins: [
      {
        // The rrweb-snapshot and rrdom bundles keep the replay's CSS parser (postcss) alive: their
        // sources, and postcss treated as side-effect free, let the recorder drop what only replay uses.
        name: 'replay-free-sources',
        enforce: 'pre',
        resolveId(id) {
          if (id === 'rrweb-snapshot' || id === 'rrdom') {
            return resolve(__dirname, `../${id}/src/index.ts`);
          }
        },
        transform(code, id) {
          if (/[\\/]node_modules[\\/]postcss[\\/]/.test(id)) {
            return { code, map: null, moduleSideEffects: false };
          }
        },
      },
    ],
  },
);
