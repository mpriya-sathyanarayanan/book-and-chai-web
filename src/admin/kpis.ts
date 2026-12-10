// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: the counts at the top, and the panels that update with them.
import { store } from "./context";
import { INACTIVE_DAYS, isInactive, deletedBooks, deletedMembers, hasNoActiveOwner, openFollowUps } from "./records";
import { renderFollowUpPanel } from "./reports";
import { renderTestBooksPanel, renderTestUsersPanel } from "./testTools";

export function updateKPIs() {
  const set = (id, v) => (document.getElementById(id).textContent = v);
  const delMembers = deletedMembers().length;
  const delBooks = deletedBooks().length;
  const followUps = openFollowUps().length;

  set("kpi-members-total", store.members.length + delMembers);
  set("kpi-members", store.members.length);
  set("kpi-members-deleted", delMembers);
  set("kpi-books-total", store.books.length + delBooks);
  set("kpi-books", store.books.length);
  set("kpi-available", store.books.filter((b) => b.status === "Available").length);
  set("kpi-books-out", store.books.filter((b) => b.status !== "Available").length);
  set("kpi-books-deleted", delBooks);
  const orphans = store.books.filter(hasNoActiveOwner).length;
  const inactive = store.books.filter(isInactive).length;
  const inactiveEl = document.getElementById("kpi-books-inactive");
  inactiveEl.textContent = inactive ? `${inactive} inactive for ${INACTIVE_DAYS}+ days →` : "";
  inactiveEl.classList.toggle("hidden", inactive === 0);
  const orphanEl = document.getElementById("kpi-books-orphaned");
  orphanEl.textContent = orphans ? `${orphans} need${orphans === 1 ? "s" : ""} attention: owner removed →` : "";
  orphanEl.classList.toggle("hidden", orphans === 0);
  set("kpi-requests", store.requests.length);
  set("kpi-confirmations", store.confirmations.length);
  set("kpi-followups", followUps);
  const fuBtn = document.getElementById("kpi-followups-btn");
  const open = followUps > 0;
  fuBtn.style.borderColor = open ? "rgba(180,83,47,.55)" : "";
  fuBtn.style.background = open ? "rgba(180,83,47,.06)" : "";
  for (const id of ["kpi-followups-label", "kpi-followups", "kpi-followups-unit", "kpi-followups-hint"]) {
    document.getElementById(id).style.color = open ? "#b4532f" : "#1e2a4a";
  }
  set("kpi-followups-hint", open ? "Click to review →" : "All clear ✓");

  renderFollowUpPanel();
  renderTestBooksPanel();
  renderTestUsersPanel();
}
