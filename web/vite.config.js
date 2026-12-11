import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The web UI is a Vite + React + Tailwind app. The validated geometry core
// (src/*.js) is framework-free and shared with the node test/crosscheck
// harnesses, so it is imported directly by the React layer.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 8230,
    strictPort: true,
  },
  build: {
    sourcemap: true,
  },
});