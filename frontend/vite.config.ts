import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In Docker, nginx proxies /api instead (see nginx.conf).
export default defineConfig({
  plugins: [react()],
  // Keep fonts as files: the Content-Security-Policy does not allow data: fonts.
  build: { assetsInlineLimit: 0 },
  server: { port: 3000, proxy: { '/api': 'http://localhost:4000' } },
});
