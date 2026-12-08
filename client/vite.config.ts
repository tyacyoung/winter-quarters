import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Import the pure sim from source so Vite can resolve map JSON + .js specifiers.
      "@winter-quarters/core-sim": path.resolve(root, "../core-sim/src/index.ts"),
    },
  },
  server: {
    // In development the game server is a second process; these two calls go through Vite
    // so the page talks to one origin, as it does in production.
    proxy: {
      "/rating": "http://127.0.0.1:8787",
      "/push": "http://127.0.0.1:8787",
      "/log": "http://127.0.0.1:8787",
      "/daily": "http://127.0.0.1:8787",
    },
    fs: {
      allow: [path.resolve(root, "..")],
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // React changes far less often than the game does: its own file stays cached across deploys.
        codeSplitting: {
          groups: [{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ["@winter-quarters/core-sim"],
  },
});
