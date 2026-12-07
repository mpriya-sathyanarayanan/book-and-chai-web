import { defineConfig, type Plugin } from "vite";
import { resolve } from "node:path";

// The test site (built with --mode staging) must never be mistaken for the
// real one: search engines are told not to list it, page titles start with
// [TEST], and the member site shows a TEST SITE bar linking to production.
function testSiteMarkers(): Plugin {
  const banner = `
  <div id="test-site-banner" role="note" style="background:#b4532f;color:#fff;font:600 13px/1.4 Inter,'Noto Sans JP',sans-serif;text-align:center;padding:8px 12px;letter-spacing:.02em">
    TEST SITE: for trying things out, not the real Book &amp; Chai. テスト用サイトです。
    Real site / 本番サイト: <a href="https://book-and-chai.web.app/" style="color:#fff;text-decoration:underline">book-and-chai.web.app</a>
  </div>`;
  return {
    name: "test-site-markers",
    transformIndexHtml(html, ctx) {
      let out = html.replace("<title>", "<title>[TEST] ");
      if (!out.includes('name="robots"')) out = out.replace("<head>", `<head>\n  <meta name="robots" content="noindex, nofollow" />`);
      if (!ctx.filename.endsWith("admin.html")) out = out.replace(/(<body[^>]*>)/, `$1${banner}`);
      return out;
    }
  };
}

// Firebase Hosting serves the site at the root: book-and-chai.web.app (production)
// and book-and-chai-test.web.app (test, built with --mode staging).
export default defineConfig(({ mode }) => ({
  base: "/",
  plugins: mode === "staging" ? [testSiteMarkers()] : [],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        admin: resolve(__dirname, "admin.html")
      }
    }
  }
}));
