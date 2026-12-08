// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: the Firebase connection, the live data store and small
// helpers every part of the page uses.
import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { doc, getFirestore } from "firebase/firestore";
import { adminDbEnv, firebaseConfigFor } from "../environments";
import { EMAIL_OFF_NOTE } from "../emailSwitchList";

export const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || "").toLowerCase();
export const APP_ID = import.meta.env.VITE_APP_ID || "book-and-chai-japan";

// Which database this page uses (the Test / Production toggle in the header).
export const DB_ENV = adminDbEnv();
export const firebaseConfig = firebaseConfigFor(DB_ENV);

// Named app = separate sign-in storage. Without this, the admin page and the
// member site share one sign-in per browser, and signing out a non-admin here
// also signs out the member site's anonymous visitor in other tabs.
export const app = initializeApp(firebaseConfig, "admin-" + DB_ENV);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

// Every record the page shows, kept up to date by the listeners (listeners.ts).
export const store = {
  members: [],
  books: [],
  shelfBooks: [],
  bookContacts: [],
  requests: [],
  confirmations: [],
  reports: [],
  deletions: []
};

export function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 3200);
}

export function fmtDate(ts) {
  if (!ts) return "—";
  // Firestore server times (Timestamp) or plain milliseconds.
  const d = new Date(typeof ts?.toMillis === "function" ? ts.toMillis() : Number(ts));
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-JP", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function emailStatusBadge(sentFlag, errText) {
  let emailBadge = "";
  if (sentFlag === false && errText === EMAIL_OFF_NOTE) {
    emailBadge = `<span title="${esc(errText)}" class="badge-off inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">Email off</span>`;
  } else if (sentFlag === true) {
    emailBadge = `<span class="badge-sent inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">EmailJS Sent ✓</span>`;
  } else if (sentFlag === false) {
    const titleAttr = errText ? ` title="${esc(errText)}"` : "";
    emailBadge = `<span${titleAttr} class="badge-failed inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">EmailJS Failed</span>`;
    if (errText) {
      emailBadge += `<div class="text-[10px] text-[#b4532f] mt-0.5 max-w-[180px] truncate" title="${esc(errText)}">${esc(errText)}</div>`;
    }
  } else {
    emailBadge = `<span class="badge-unknown inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">Pre-log entry</span>`;
  }

  return emailBadge;
}

// A document in the site's data: ref("books", id).
export const ref = (...segs) => doc(db, "artifacts", APP_ID, "public", "data", ...segs);

// Strip the id the listeners add to each row.
export const fieldsOf = (row) => {
  if (!row) return null;
  const { id, ...rest } = row;
  void id;
  return rest;
};
