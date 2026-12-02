import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ mode }) => {
  const cwd = fileURLToPath(new URL('.', import.meta.url));
  const env = loadEnv(mode, cwd, '');
  return {
    root: fileURLToPath(new URL('./private-collectibles', import.meta.url)),
    publicDir: false,
    plugins: [react()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL || 'https://bydbweyercozwdxcbase.supabase.co'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY || 'public-edge-functions-only'),
    },
    server: { host: '127.0.0.1', port: 4176, fs: { allow: [cwd] } },
    build: { outDir: '../dist-private-collectibles', emptyOutDir: true },
  };
});
