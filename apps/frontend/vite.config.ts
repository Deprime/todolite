import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// The backend takes its port from PORT in the root .env; scripts/dev.ts hands that environment
// on to this process. 3000 is the default on both sides.
const backendUrl = `http://127.0.0.1:${process.env.PORT || 3000}`;

// https://vite.dev/config/
export default defineConfig({
  // Paraglide JS compiles messages/*.json into src/paraglide (git-ignored) before every dev
  // run and build; `bun run check` does the same for svelte-check, which runs without Vite.
  plugins: [paraglideVitePlugin({ project: './project.inlang' }), tailwindcss(), svelte()],
  server: {
    port: 5173,
    // Same-origin API in development: cookies and the CSRF origin check work exactly as in
    // production, where the frontend is served by the backend process itself.
    proxy: {
      '/api': {
        target: backendUrl,
        changeOrigin: false,
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
