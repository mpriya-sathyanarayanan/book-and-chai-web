// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Notifications shown on My page (the emails still go out separately).

import { NOTIF_SEEN_KEY, currentMember, memberData } from "./member";
import { contactedAtFor, latestRequestFor, myBooks, myBorrowing } from "./mypage";
import { bookById } from "./shelf";
import { toMillis, toMillisOrNull } from "./util";

// ---------- Notifications (shown on My page; the emails still go out) ----------
function seenMap() {
  try {
    return JSON.parse(localStorage.getItem(NOTIF_SEEN_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
export function getNotifSeen() {
  return currentMember ? Number(seenMap()[currentMember.id] || 0) : 0;
}
export function setNotifSeen(ms) {
  if (!currentMember) return;
  const map = seenMap();
  map[currentMember.id] = ms;
  localStorage.setItem(NOTIF_SEEN_KEY, JSON.stringify(map));
}

export function myNotifications() {
  if (!currentMember) return [];
  const items = [];
  for (const r of memberData.ownerRequests) {
    items.push({ kind: r.type === "Waitlist" ? "waitlist" : "request", at: reqTime(r), bookId: String(r.bookId), title: r.bookTitle, request: r, book: bookById(r.bookId) });
    // The member cancelled their request (My requests): it's Available again.
    const cancelledAt = r.type !== "Waitlist" ? toMillisOrNull(r.cancelledAt) : null;
    if (cancelledAt) {
      items.push({ kind: "request_cancelled", at: cancelledAt, bookId: String(r.bookId), title: r.bookTitle, request: r, book: bookById(r.bookId), followUp: true });
    }
  }
  // A member reported that one of my books' status looks wrong (with their
  // note, if any). Who reported it stays with the organizer.
  for (const c of memberData.checkins) {
    const book = bookById(c.bookId);
    if (!book || !memberData.bookIds.has(String(c.bookId))) continue;
    items.push({ kind: "checkin", at: toMillis(c.at), bookId: String(c.bookId), title: book.title, book, note: c.note || "" });
  }
  // After I emailed the requester: "Did you hand it over?" until the book moves on.
  for (const book of myBooks()) {
    if (book.status !== "Requested") continue;
    const req = latestRequestFor(book.id);
    const contactedAt = req ? contactedAtFor(book.id, req) : null;
    if (contactedAt) items.push({ kind: "handover_check", at: contactedAt, bookId: String(book.id), title: book.title, book, request: req, followUp: true });
  }
  // Books I asked for: my request (my own action, never "new"), and what
  // happened to the book after it (handed over / available again).
  for (const r of myBorrowing()) {
    const bookId = String(r.bookId);
    if (memberData.bookIds.has(bookId)) continue;
    const at = reqTime(r);
    items.push({ kind: r.type === "Waitlist" ? "my_waitlist" : "my_request", at, own: true, bookId, title: r.bookTitle, book: bookById(bookId) });
    const book = bookById(bookId);
    const changedAt = book?.lastEventAt ? toMillisOrNull(book.lastEventAt) : null;
    if (r.type === "Waitlist") {
      // Waiting for it: tell me when it's back (with Request now), or that
      // someone else requested it first. A handover to the member who was
      // ahead of me isn't news for me.
      if (book && changedAt && changedAt > at) {
        if (book.status === "Available" && book.lastEvent === "available") {
          items.push({ kind: "my_waitlist_available", at: changedAt, bookId, title: book.title, book });
        } else if (book.status === "Requested" && book.lastEvent === "requested") {
          items.push({ kind: "my_waitlist_missed", at: changedAt, bookId, title: book.title, book });
        }
      }
    } else if (book && changedAt && changedAt > at && (book.lastEvent === "borrowed" || book.lastEvent === "available")) {
      items.push({ kind: book.lastEvent === "borrowed" ? "my_handed_over" : "my_available", at: changedAt, bookId, title: book.title, book });
    }
  }
  return items.sort((a, b) => b.at - a.at);
}

// When a request was made: the server's time (requestedAt) when the record
// has it, else the requester's device time (createdAt, older records). Used
// wherever a request is compared with a book's server-stamped changes.
export function reqTime(r) {
  return toMillisOrNull(r?.requestedAt) ?? (Number(r?.createdAt) || 0);
}

export function isNewNotification(n, seen) {
  return !n.own && n.at > seen;
}

export function newNotificationCount() {
  const seen = getNotifSeen();
  return myNotifications().filter((n) => isNewNotification(n, seen)).length;
}
