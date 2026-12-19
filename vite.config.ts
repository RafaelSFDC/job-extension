import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import manifest from "./manifest.json";
import { fileURLToPath, URL } from "node:url";

const DEV_PORT = 5173;

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react(), crx({ manifest })],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: DEV_PORT,
    strictPort: true,
    hmr: {
      port: DEV_PORT,
    },
  },
  build: {
    rollupOptions: {
      input: {
        widget: fileURLToPath(new URL("./index.html", import.meta.url)),
      },
    },
  },
});
