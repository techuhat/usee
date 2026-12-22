import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const applicationDirectory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: applicationDirectory,
  // Relative asset URLs, so the build works when served from app://renderer/.
  base: './',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    emptyOutDir: true,
    outDir: path.join(applicationDirectory, 'dist', 'renderer'),
    sourcemap: true,
    // Only the Chromium in our own Electron reads this CSS. Rewritten for older browsers,
    // `light-dark()` would follow the window's theme even inside a part that is always dark.
    cssTarget: false,
  },
});
