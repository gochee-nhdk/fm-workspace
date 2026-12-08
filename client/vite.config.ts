import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') }
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:3000' }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-excel-style': ['xlsx-js-style'],
          'vendor-icons': ['sf-symbols-lib'],
          'vendor-utils': ['clsx', 'tailwind-merge', 'zustand', 'axios'],
        }
      }
    },
    chunkSizeWarningLimit: 1000
  }
});
