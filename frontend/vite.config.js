// vite.config.js: builds the React app in client/ into public/app/, which the
// Express server serves at /app/. In development, `npm run client` serves it on
// port 5173 and forwards /api calls to the Express server on port 3000.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'client',
  base: '/app/',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../public/app', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
