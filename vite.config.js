import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    // The dual WebGPU/WebGL renderer stays off the initial UI import path.
    chunkSizeWarningLimit: 1250,
  },
});
