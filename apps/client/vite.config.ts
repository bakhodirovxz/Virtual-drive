import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { mapFiles } from './vite/map-files.ts';

const repo = fileURLToPath(new URL('../..', import.meta.url));

// `--mode phone` opens the server to the local network over HTTPS. Browsers allow WebGPU
// only on HTTPS or localhost. The certificate is self-signed, so the phone shows a warning.
export default defineConfig(({ mode }) => {
  const phone = mode === 'phone';
  const server = { strictPort: true, host: phone ? '0.0.0.0' : 'localhost' };
  return {
    plugins: [react(), mapFiles(), phone && basicSsl()],
    // Written out, because Vite looks for the repo only once. A server that restarted while pnpm
    // was rewriting its files found nothing, and refused the WASM file from then on.
    server: { ...server, port: 5173, fs: { allow: [repo] } },
    preview: { ...server, port: 4173 },
  };
});
