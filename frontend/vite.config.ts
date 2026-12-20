import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In Docker, nginx proxies /api instead (see nginx.conf).
export default defineConfig({
  plugins: [react()],
  server: { port: 3000, proxy: { '/api': 'http://localhost:4000' } },
});
