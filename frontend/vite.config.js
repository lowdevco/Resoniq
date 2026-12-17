import { copyFile } from "node:fs/promises";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vercel serves dist/404.html, with a real 404 status, for any address no rewrite
// matches. It's the app itself, which then shows its "Page not found" screen.
const notFoundPage = {
  name: "spa-404",
  apply: "build",
  async closeBundle() {
    await copyFile("dist/index.html", "dist/404.html");
  },
};

export default defineConfig({
  plugins: [react(), notFoundPage],
  server: {
    port: 5173,
    host: true,
  },
  test: {
    environment: "jsdom",
  },
});
