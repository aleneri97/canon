import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// canon:slot imports

export default defineConfig({
  plugins: [
    react(),
    // canon:slot plugins
  ],
  // canon:slot options
});
