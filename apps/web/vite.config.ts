import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

function readWorkbenchToken(): string {
  const tokenPath = path.resolve(__dirname, '../../data/tmp/session-token.txt');
  if (fs.existsSync(tokenPath)) {
    return fs.readFileSync(tokenPath, 'utf8').trim();
  }
  return '';
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'inject-workbench-token',
      apply: 'serve',
      transformIndexHtml(html) {
        const token = readWorkbenchToken();
        return html.replace('__WORKBENCH_TOKEN__', token);
      }
    }
  ],
  server: {
    host: '127.0.0.1',
    port: 4310,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4311',
        changeOrigin: false
      }
    }
  }
});
