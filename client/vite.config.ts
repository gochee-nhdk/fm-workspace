import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const stampServiceWorkerBuildId = {
  name: 'stamp-service-worker-build-id',
  closeBundle() {
    const distDir = path.resolve(__dirname, 'dist');
    const swPath = path.join(distDir, 'sw.js');
    if (!fs.existsSync(swPath)) return;
    const indexPath = path.join(distDir, 'index.html');
    const seed = fs.existsSync(indexPath)
      ? fs.readFileSync(indexPath, 'utf8')
      : String(Date.now());
    const buildId = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12);
    const content = fs.readFileSync(swPath, 'utf8').replace(/__BUILD_ID__/g, buildId);
    fs.writeFileSync(swPath, content, 'utf8');
  },
};

export default defineConfig({
  plugins: [react(), stampServiceWorkerBuildId],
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
