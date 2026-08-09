import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import devCapture from './tools/dev-capture.js';

// Two pages: the marketing site at / and the builder at /app/.
// `appType: 'mpa'` turns off the single-page fallback so /app/ resolves to a
// real file in dev exactly as it will in production.
export default defineConfig({
  appType: 'mpa',
  plugins: [devCapture()],
  server: { port: 5173, open: false },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        marketing: resolve(__dirname, 'index.html'),
        builder: resolve(__dirname, 'app/index.html'),
        login: resolve(__dirname, 'login/index.html'),
        account: resolve(__dirname, 'account/index.html'),
      },
    },
  },
});
