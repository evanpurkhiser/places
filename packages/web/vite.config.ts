import {defineConfig, loadEnv} from 'vite';

import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {brotliCompressSync, constants} from 'node:zlib';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), 'PLACES_');
  const backend = {
    target: env.PLACES_API_URL || 'http://127.0.0.1:5188',
    changeOrigin: true,
  };
  const proxy = {
    '/rpc': backend,
    '/api/catalog': backend,
  };

  return {
    plugins: [
      {
        name: 'precompress-assets',
        apply: 'build',
        // Vite rewrites preload dependencies during generateBundle.
        writeBundle({dir}, bundle) {
          if (!dir) {
            return;
          }

          for (const name of Object.keys(bundle)) {
            if (!/\.(js|css|wasm)$/.test(name)) {
              continue;
            }

            const file = path.join(dir, name);
            const compressed = brotliCompressSync(readFileSync(file), {
              params: {[constants.BROTLI_PARAM_QUALITY]: 9},
            });
            writeFileSync(`${file}.br`, compressed);
          }
        },
      },
    ],
    build: {
      rollupOptions: {
        output: {manualChunks: {maplibre: ['maplibre-gl']}},
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5187,
      strictPort: true,
      allowedHosts: ['5187.prk.network'],
      proxy,
    },
    preview: {
      host: '127.0.0.1',
      port: 5187,
      strictPort: true,
      allowedHosts: ['5187.prk.network'],
      proxy,
    },
  };
});
