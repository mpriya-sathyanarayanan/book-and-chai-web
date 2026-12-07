// The two Firebase projects behind Book & Chai.
//   production: book-and-chai.web.app       (real members only; settings from .env / GitHub Variables)
//   test:       book-and-chai-test.web.app  (test members and books; emails off)
// Each site uses its own database (VITE_SITE_ENV=test in .env.staging builds
// the test site). The Test / Production toggle in the admin header opens the
// other site's admin page; only on a local dev server (npm run dev) does it
// switch the database in place instead.
// Web app settings aren't secret: they are bundled into the public site.

export type DbEnv = "production" | "test";

export const PROD_FIREBASE_CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

export const TEST_FIREBASE_CONFIG = {
  apiKey: "AIzaSyDVTjP4o_PDPxWrys8E28RFiI4s08U5Be4",
  authDomain: "book-and-chai-test.firebaseapp.com",
  projectId: "book-and-chai-test",
  storageBucket: "book-and-chai-test.firebasestorage.app",
  messagingSenderId: "387659142206",
  appId: "1:387659142206:web:44e4b831dfc23c62d4ed6f"
};

// Which database this build's member site uses.
export const SITE_ENV: DbEnv = import.meta.env.VITE_SITE_ENV === "test" ? "test" : "production";

export const firebaseConfigFor = (env: DbEnv) => (env === "test" ? TEST_FIREBASE_CONFIG : PROD_FIREBASE_CONFIG);

export const SITE_URLS: Record<DbEnv, string> = {
  production: "https://book-and-chai.web.app/",
  test: "https://book-and-chai-test.web.app/"
};

const isLocal = () => ["localhost", "127.0.0.1"].includes(location.hostname);

// Admin page: which database to show. On the real sites that's the site's own;
// locally it's the one last picked with the toggle (remembered per browser).
const ADMIN_DB_KEY = "book_and_chai_admin_db_v1";
export function adminDbEnv(): DbEnv {
  if (!isLocal()) return SITE_ENV;
  try {
    const saved = localStorage.getItem(ADMIN_DB_KEY);
    if (saved === "test" || saved === "production") return saved;
  } catch {}
  return SITE_ENV;
}

// Toggle clicked: open the other site's admin page (locally: reload on the other database).
export function switchAdminDb(env: DbEnv) {
  if (!isLocal()) {
    location.href = SITE_URLS[env] + "admin.html";
    return;
  }
  try { localStorage.setItem(ADMIN_DB_KEY, env); } catch {}
  location.reload();
}
