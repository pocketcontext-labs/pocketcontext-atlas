import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const safeName = (name: string) =>
  name.replace(/\.[cm]?js$/, "").replace(/[^A-Za-z0-9_-]+/g, "-") || "chunk";

const publicDomain = process.env.POCKETCONTEXT_DEV_PUBLIC_DOMAIN;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        chunkFileNames: (chunk) => `assets/${safeName(chunk.name)}-[hash].js`,
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    cors: false,
    fs: { strict: true, allow: [fileURLToPath(new URL(".", import.meta.url))] },
    hmr: publicDomain ? false : undefined,
    ws: publicDomain
      ? false
      : {
          path: "/__ui_hmr",
          clientPort: Number(process.env.POCKETCONTEXT_DEV_PORT || 8096),
        },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    testTimeout: 20000,
  },
});
