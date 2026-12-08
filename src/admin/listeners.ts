// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: live listeners on every collection; each change re-renders.
import { collection, onSnapshot } from "firebase/firestore";
import { db, APP_ID, store, showToast } from "./context";
import { mergeBookContacts } from "./records";
import { backfillMemberEmails, moveOwnerDetailsToPrivate, splitOldRequests, loadedCols } from "./housekeeping";
import { updateKPIs } from "./kpis";
import { renderTable } from "./table";

let unsubscribers = [];

export function startListeners() {
  stopListeners();
  const base = ["artifacts", APP_ID, "public", "data"];

  const bind = (colName, sortField) => {
    const colRef = collection(db, ...base, colName);
    const unsub = onSnapshot(
      colRef,
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        rows.sort((a, b) => (b[sortField] || b.createdAt || 0) - (a[sortField] || a.createdAt || 0));
        if (colName === "books") {
          store.shelfBooks = rows;
          mergeBookContacts();
          moveOwnerDetailsToPrivate(rows);
        } else if (colName === "book_contacts") {
          store.bookContacts = rows;
          mergeBookContacts();
        } else {
          store[colName] = rows;
        }
        loadedCols.add(colName);
        if (colName === "members") backfillMemberEmails(rows);
        if (colName === "requests" || colName === "confirmations") splitOldRequests();
        updateKPIs();
        renderTable();
      },
      (err) => {
        console.error(`Error loading ${colName}:`, err);
        showToast(`Firestore read error on ${colName}: ${err.message}`);
      }
    );
    unsubscribers.push(unsub);
  };

  bind("members", "createdAt");
  bind("books", "createdAt");
  bind("book_contacts", "updatedAt");
  bind("requests", "createdAt");
  bind("confirmations", "confirmedAt");
  bind("deletions", "deletedAt");
  bind("reports", "updatedAt");
}

export function stopListeners() {
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [];
}
