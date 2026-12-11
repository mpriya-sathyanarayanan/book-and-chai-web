// @ts-nocheck  -- migrated from the single-file admin page; add types gradually
// Admin page entry. The page's parts live in src/admin/:
//   context.ts      Firebase connection, the data store, shared helpers
//   listeners.ts    live listeners on every collection
//   housekeeping.ts once-per-visit repairs of older records
//   records.ts      what the tables and counts show, worked out from the store
//   kpis.ts         the counts at the top
//   table.ts        tabs, search, the table for each tab, CSV export
//   reports.ts      follow-up panel, report conversations, status fixes
//   actions.ts      edit, delete and undo
//   testTools.ts    test books and clearing the test database
//   emailCounts.ts  the Emails sent panel (emails per day, Gmail allowance)
// Each module registers its own click handlers when it is imported.
import "./admin.css";
import { signInWithPopup, signOut, onAuthStateChanged } from "firebase/auth";
import { switchAdminDb } from "./environments";
import { setupEmailSwitches } from "./adminEmailSwitches";
import { setupEmailCounts } from "./admin/emailCounts";
import { auth, db, provider, ADMIN_EMAIL, APP_ID, DB_ENV, esc } from "./admin/context";
import { startListeners, stopListeners } from "./admin/listeners";
import { switchTab, getActiveTab } from "./admin/table";
import "./admin/reports";
import "./admin/actions";
import "./admin/testTools";

// Test / Production toggle in the header: shows which database this page
// uses; clicking the other one opens that site's admin page.
document.documentElement.dataset.dbEnv = DB_ENV;
document.querySelectorAll("[data-db-env]").forEach((btn) => {
  const on = btn.dataset.dbEnv === DB_ENV;
  btn.classList.toggle("is-active", on);
  btn.setAttribute("aria-pressed", String(on));
  btn.addEventListener("click", () => {
    if (on) return;
    switchAdminDb(btn.dataset.dbEnv);
  });
});

// Full reload like a hard refresh: a unique ?r= makes the browser fetch the
// latest page instead of a cached copy (assets are content-hashed, so they
// update with it). Sign-in is kept, and the member record repair runs again.
document.getElementById("refresh-btn").addEventListener("click", () => {
  document.getElementById("refresh-icon").classList.add("animate-spin");
  const url = new URL(window.location.href);
  url.searchParams.set("r", String(Date.now()));
  window.location.replace(url.toString());
});

document.getElementById("signin-btn").addEventListener("click", async () => {
  const errBox = document.getElementById("gate-error");
  errBox.classList.add("hidden");
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    errBox.textContent = err.message || "Google sign-in failed.";
    errBox.classList.remove("hidden");
  }
});

document.getElementById("signout-btn").addEventListener("click", () => signOut(auth));

const emailCounts = setupEmailCounts();
const emailSwitches = setupEmailSwitches({ dbEnv: DB_ENV, db, auth, provider, adminEmail: ADMIN_EMAIL, appId: APP_ID, esc });

onAuthStateChanged(auth, async (user) => {
  const gate = document.getElementById("gate-screen");
  const dash = document.getElementById("dashboard");
  const controls = document.getElementById("auth-controls");
  const errBox = document.getElementById("gate-error");

  if (!user) {
    stopListeners();
    emailSwitches.stop();
    gate.classList.remove("hidden");
    dash.classList.add("hidden");
    controls.classList.add("hidden");
    return;
  }

  if ((user.email || "").toLowerCase() !== ADMIN_EMAIL) {
    await signOut(auth);
    errBox.textContent = `Access denied for ${user.email || "this account"}. Please sign in with ${ADMIN_EMAIL}.`;
    errBox.classList.remove("hidden");
    return;
  }

  document.getElementById("admin-email-badge").textContent = user.email;
  gate.classList.add("hidden");
  dash.classList.remove("hidden");
  controls.classList.remove("hidden");
  switchTab(getActiveTab());
  startListeners();
  emailSwitches.start();
  emailCounts.start();
});
