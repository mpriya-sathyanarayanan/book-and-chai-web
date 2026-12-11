// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: what the tables and counts show, worked out from the store.
import { store, esc, fmtDate } from "./context";

// The Books tab shows each public book with its private owner details.
export function mergeBookContacts() {
  const byId = new Map(store.bookContacts.map((c) => [String(c.id), c]));
  store.books = store.shelfBooks.map((b) => {
    const c = byId.get(String(b.id));
    return c ? { ...b, ownerEmail: c.ownerEmail, ownerMemberId: c.ownerMemberId, handoverRequestId: c.handoverRequestId || "" } : b;
  });
}

// Latest borrower email for a book, from the admin-only status updates.
export function borrowerEmailFor(book) {
  if (book.status !== "Borrowed") return "";
  const latest = store.confirmations
    .filter((c) => String(c.bookId) === String(book.id) && c.actionType === "mark-borrowed")
    .sort((a, b) => (b.confirmedAt || 0) - (a.confirmedAt || 0))[0];
  return latest?.recipientEmail || book.borrowerEmail || "";
}

export const ACTIVITY_LABELS = { listed: "Added", requested: "Requested", waitlisted: "Waitlist joined", borrowed: "Handed over", available: "Available again" };
// Books with no activity for this long are flagged so the organizer can
// check the owner still has them.
export const INACTIVE_DAYS = 60;
export const DAY_MS = 24 * 60 * 60 * 1000;

// When the book last had activity (falls back to when it was added).
export function lastActivityMs(b) {
  const ms = b.lastEventAt?.toMillis ? b.lastEventAt.toMillis() : b.lastEventAt?.seconds ? b.lastEventAt.seconds * 1000 : null;
  return b.lastEvent && ms ? ms : Number(b.createdAt) || null;
}
export const daysSinceActivity = (b) => {
  const ms = lastActivityMs(b);
  return ms ? Math.floor((Date.now() - ms) / DAY_MS) : null;
};
export const isInactive = (b) => (daysSinceActivity(b) ?? 0) >= INACTIVE_DAYS;

export function lastActivityCell(b) {
  const ms = lastActivityMs(b);
  const label = b.lastEvent && b.lastEventAt ? ACTIVITY_LABELS[b.lastEvent] || b.lastEvent : "Added";
  const badge = isInactive(b)
    ? `<span class="mt-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#8a5a00]/10 text-[#8a5a00] border border-[#8a5a00]/30" title="Nothing has happened with this book for ${INACTIVE_DAYS}+ days. Check with the owner that it's still available, then update or remove it.">Inactive ${daysSinceActivity(b)} days</span>`
    : "";
  return `<div class="text-[#161b26]">${esc(label)}</div><div class="text-[11px]">${fmtDate(ms)}</div>${badge}`;
}

// The deletions collection holds both deleted books (no kind) and deleted members (kind: "member").
// Restored entries (Undo) stay for the record but leave the Deleted lists.
export const deletedBooks = () => store.deletions.filter((d) => d.kind !== "member" && !d.restoredAt);
export const deletedMembers = () => store.deletions.filter((d) => d.kind === "member" && !d.restoredAt);
// A book whose owner is no longer an active member can't be updated from the site.
export const hasNoActiveOwner = (b) => !store.members.some((m) => (m.memberId || m.id) === b.ownerMemberId);
export const flaggedForFollowUp = (c) => c.followUpRequired !== false && (c.actionType === "checkin_flag" || Boolean(c.followUpRequired));
export const reportFor = (id) => store.reports.find((r) => String(r.id) === String(id)) || null;
export const openFollowUps = () =>
  store.confirmations.filter((c) => flaggedForFollowUp(c) && !c.followUpResolved && reportFor(c.id)?.state !== "resolved");

export function rowsFor(tab) {
  if (tab === "deletions") return deletedBooks();
  if (tab === "deletedMembers") return deletedMembers();
  if (tab === "books" && document.getElementById("inactive-filter").checked) {
    return store.books.filter(isInactive);
  }
  if (tab === "confirmations" && document.getElementById("followup-filter").checked) {
    return store.confirmations.filter(flaggedForFollowUp);
  }
  return store[tab] || [];
}
