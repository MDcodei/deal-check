import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import manifest from "./manifest.config";

export default defineConfig(({ mode }) => ({
  plugins: [react(), crx({ manifest })],
  build: {
    // Sourcemaps ship with the unpacked extension so DevTools stack traces show
    // real file/function names. `npm run build:debug` also skips minification.
    sourcemap: true,
    minify: mode !== "debug",
    rollupOptions: {
      input: {
        // offscreen.html isn't referenced anywhere in manifest.json, so
        // crx() won't discover it automatically — add it explicitly.
        offscreen: "src/offscreen/offscreen.html",
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    hmr: {
      port: 5173,
    },
  },
}));
