import { defineConfig } from "vite";
import { resolve } from "node:path";

// GitHub Pages serves this repo at /book-and-chai/
export default defineConfig({
  base: "/book-and-chai-web/",
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        admin: resolve(__dirname, "admin.html")
      }
    }
  }
});
