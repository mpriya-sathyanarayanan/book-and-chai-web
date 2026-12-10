// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Notifications shown on My page (the emails still go out separately).

import { cachedEvents, ensureEvents, historyLoaded, roundSteps } from "./history";
import { renderMemberNav } from "./login";
import { NOTIF_SEEN_KEY, currentMember, memberData } from "./member";
import { contactedAtFor, latestRequestFor, myBooks, myBorrowing, renderMyPage } from "./mypage";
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

// History steps that tell what became of a request.
const ROUND_STEPS = new Set(["requested", "handed_over", "returned", "passed_along", "available", "cancelled"]);

export function myNotifications() {
  if (!currentMember) return [];
  const items = [];
  // A Pass Along book that came to me: its older requests and reports were
  // for the previous holder, not me.
  const before = (bookId, at) => {
    const book = bookById(bookId);
    return book?.tier === "pass-along" && at < (memberData.holderSince.get(String(bookId)) || 0);
  };
  for (const r of memberData.ownerRequests) {
    if (before(r.bookId, reqTime(r))) continue;
    items.push({ kind: r.type === "Waitlist" ? "waitlist" : "request", at: reqTime(r), bookId: String(r.bookId), title: r.bookTitle, request: r, book: bookById(r.bookId) });
    // The member cancelled their request (My requests): it's Available again.
    const cancelledAt = r.type !== "Waitlist" ? toMillisOrNull(r.cancelledAt) : null;
    if (cancelledAt) {
      items.push({ kind: "request_cancelled", at: cancelledAt, bookId: String(r.bookId), title: r.bookTitle, request: r, book: bookById(r.bookId), followUp: true });
    }
  }
  // After I emailed the requester: "Did you hand it over?" until the book moves on.
  for (const book of myBooks()) {
    if (book.status !== "Requested") continue;
    const req = latestRequestFor(book.id);
    const contactedAt = req ? contactedAtFor(book.id, req) : null;
    if (contactedAt) items.push({ kind: "handover_check", at: contactedAt, bookId: String(book.id), title: book.title, book, request: req, followUp: true });
  }
  // Books I asked for: my request (my own action, never "new"), and what
  // happened with MY request, from the book's history: handed over to me,
  // returned, or back on the shelf without reaching me. A handover to
  // someone else isn't mine. (Histories load in the background.)
  const asked = myBorrowing().filter((r) => !memberData.bookIds.has(String(r.bookId)));
  ensureEvents(asked.map((r) => bookById(r.bookId)).filter(Boolean), () => {
    renderMemberNav();
    renderMyPage();
  });
  for (const r of asked) {
    const bookId = String(r.bookId);
    const at = reqTime(r);
    items.push({ kind: r.type === "Waitlist" ? "my_waitlist" : "my_request", at, own: true, bookId, requestId: r.id, title: r.bookTitle, book: bookById(bookId) });
    const book = bookById(bookId);
    const changedAt = book?.lastEventAt ? toMillisOrNull(book.lastEventAt) : null;
    if (r.type === "Waitlist") {
      // Waiting for it: tell me when it's back (with Request now), or that
      // someone else requested it first. A handover to the member who was
      // ahead of me isn't news for me.
      if (book && changedAt && changedAt > at) {
        if (book.status === "Available" && book.lastEvent === "available") {
          items.push({ kind: "my_waitlist_available", at: changedAt, bookId, requestId: r.id, title: book.title, book });
        } else if (book.status === "Requested" && book.lastEvent === "requested") {
          items.push({ kind: "my_waitlist_missed", at: changedAt, bookId, requestId: r.id, title: book.title, book });
        }
      }
    } else if (book && historyLoaded(bookId) && !cachedEvents(bookId).some((e) => e.at > at && ROUND_STEPS.has(e.type))) {
      // Older books kept no history of the steps: only the latest change is
      // known (a Borrowed book whose only change since my request is the handover).
      if (changedAt && changedAt > at && (book.lastEvent === "borrowed" || book.lastEvent === "available")) {
        const kind = book.lastEvent === "borrowed" && book.status === "Borrowed" ? "my_handed_over" : "my_available";
        items.push({ kind, at: changedAt, bookId, requestId: r.id, title: book.title, book });
      }
    } else if (book && historyLoaded(bookId)) {
      const s = roundSteps(book, at);
      const base = { bookId, requestId: r.id, title: book.title, book };
      if (s.handedAt) items.push({ kind: "my_handed_over", at: s.handedAt, ...base });
      // A Lend book back with its owner (a Pass Along one I passed on myself is my own news).
      if (s.finishedAt && !s.passAlong) items.push({ kind: "my_returned", at: s.finishedAt, ...base });
      if (s.endedAt) items.push({ kind: "my_available", at: s.endedAt, ...base });
    } else if (book && changedAt && changedAt > at && book.lastEvent === "available") {
      // History not here yet: the book is back on the shelf, whoever had it.
      items.push({ kind: "my_available", at: changedAt, bookId, requestId: r.id, title: book.title, book });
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
