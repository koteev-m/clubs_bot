import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/app/react/' : '/',
  plugins: [react()],
  build: {
    // The two entry pages share dependencies. Keep their imports in the modules,
    // reserving index-* for the entry assets referenced directly by index.html.
    modulePreload: false,
    rollupOptions: {
      input: { index: 'index.html', station: 'station.html' },
      output: {
        chunkFileNames: (chunk) =>
          chunk.name === 'index' ? 'assets/shared-[hash].js' : 'assets/[name]-[hash].js',
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api/platform': 'http://127.0.0.1:8080',
      '/api/client': 'http://127.0.0.1:8080',
    },
  },
}));
