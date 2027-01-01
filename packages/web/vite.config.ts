import {defineConfig, loadEnv} from 'vite';
import {compression, defineAlgorithm} from 'vite-plugin-compression2';

import {constants} from 'node:zlib';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), 'PLACES_');
  const backend = {
    target: env.PLACES_API_URL || 'http://127.0.0.1:5188',
    changeOrigin: true,
  };
  const proxy = {
    '/api/transit': backend,
    '/rpc': backend,
    '/api/catalog': backend,
    '/api/voice': {...backend, changeOrigin: false, ws: true},
  };

  return {
    plugins: [
      compression({
        include: /\.(js|css|wasm)$/,
        algorithms: [
          defineAlgorithm('brotliCompress', {
            params: {[constants.BROTLI_PARAM_QUALITY]: 9},
          }),
        ],
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            maplibre: ['maplibre-gl'],
            vendor: [
              'react-dom/client',
              'motion/react',
              '@tanstack/react-db',
              '@tanstack/electric-db-collection',
              '@base-ui/react/combobox',
              'zod',
            ],
          },
        },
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
