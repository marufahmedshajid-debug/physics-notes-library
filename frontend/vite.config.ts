import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // In development run the API with `npx vercel dev` (port 3000) from the project root
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
