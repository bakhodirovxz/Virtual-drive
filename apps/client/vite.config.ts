import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { mapFiles } from './vite/map-files.ts';

// `--mode phone` opens the server to the local network over HTTPS. Browsers allow WebGPU
// only on HTTPS or localhost. The certificate is self-signed, so the phone shows a warning.
export default defineConfig(({ mode }) => {
  const phone = mode === 'phone';
  const server = { strictPort: true, host: phone ? '0.0.0.0' : 'localhost' };
  return {
    plugins: [react(), mapFiles(), phone && basicSsl()],
    server: { ...server, port: 5173 },
    preview: { ...server, port: 4173 },
  };
});
