import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import manifest from "./manifest.json";
import path from "path";
import { resolve } from "path";

const DEV_PORT = 5173;

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react(), crx({ manifest })],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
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
        widget: resolve(__dirname, "index.html"),
      },
    },
  },
});
