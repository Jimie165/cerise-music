import { defineConfig } from 'electron-vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };
const sharedAlias = { '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)) };

export default defineConfig({
  main: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@main': fileURLToPath(new URL('./src/main', import.meta.url)),
        '@resources': fileURLToPath(new URL('./resources', import.meta.url)),
      },
    },
  },
  preload: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@preload': fileURLToPath(new URL('./src/preload', import.meta.url)),
      },
    },
    build: {
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: {
    define: { 'import.meta.env.APP_VERSION': JSON.stringify(version) },
    resolve: {
      alias: {
        ...sharedAlias,
        '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url)),
      },
    },
    plugins: [
      tailwindcss(),
      react(),
      {
        name: 'development-csp',
        apply: 'serve',
        transformIndexHtml(html) {
          // React Refresh and Vite's CSS updates inject inline content in development.
          return html
            .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
            .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'");
        },
      },
    ],
  },
});
