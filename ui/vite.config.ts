import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const daemon = "http://127.0.0.1:" + (process.env.HARNESS_PORT || "4317");
const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  base: "/ui/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/v1": daemon,
      "/health": daemon,
    },
  },
  build: {
    outDir: resolve(here, "../dist/ui"),
    emptyOutDir: true,
    license: { fileName: "THIRD_PARTY_LICENSES.md" },
    cssCodeSplit: false,
    sourcemap: false,
    rollupOptions: {
      output: {
        codeSplitting: false,
        entryFileNames: "app.js",
        chunkFileNames: "chunk-[name].js",
        assetFileNames: (assetInfo) => {
          const names = assetInfo.names ?? [];
          if (names.some((name) => name.endsWith(".css"))) return "styles.css";
          return "[name][extname]";
        },
      },
    },
  },
});
