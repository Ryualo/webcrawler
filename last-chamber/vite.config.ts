import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const worker = process.env.WORKER_URL ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    // The browser sees one origin, as in production. The proxy hop drops Origin because the
    // Worker would otherwise see the dev server's port as a foreign site.
    proxy: {
      '/api': {
        target: worker,
        ws: true,
        changeOrigin: true,
        configure: (p) => {
          p.on('proxyReq', (r) => r.removeHeader('origin'));
          p.on('proxyReqWs', (r) => r.removeHeader('origin'));
        },
      },
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: { output: { manualChunks: (id) => (/node_modules\/(three|@react-three)\//.test(id) ? 'three' : undefined) } },
  },
});
