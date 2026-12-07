import { defineConfig } from "vite";
import { resolve } from "node:path";

// Firebase Hosting serves the site at the root: book-and-chai.web.app (production)
// and book-and-chai-test.web.app (test, built with --mode staging).
export default defineConfig({
  base: "/",
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        admin: resolve(__dirname, "admin.html")
      }
    }
  }
});
