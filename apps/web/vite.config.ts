import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => {
  const env = command === 'serve' ? loadEnv(mode, fileURLToPath(new URL('../..', import.meta.url)), '') : {};
  const target = `http://127.0.0.1:${env.PORT ?? '3001'}`;
  const proxy = { target, changeOrigin: false };
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173, proxy: { '/api': proxy, '/health': proxy, '/app-config.json': proxy } },
  };
});
