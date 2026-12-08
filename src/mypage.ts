// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// My page: My books, notifications, favourites and the actions on them.

import { collection, doc, getDocs, serverTimestamp, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { toggleFavorite } from "./favorites";
import { db } from "./firebase";
import {
  addBookEvent,
  cachedEvents,
  ensureEvents,
  eventCache,
  eventStamp,
  openProgressModal,
  progressStepsHtml
} from "./history";
import { t } from "./i18n";
import { renderMemberNav } from "./login";
import { currentMember, loadMemberSession, memberData, requesterEmail } from "./member";
import { cancelMyRequest, myRequestOn, myRequestsSorted, renderMyRequestsPanel, tellOwnerReturned } from "./myrequests";
import {
  getNotifSeen,
  isNewNotification,
  myNotifications,
  newNotificationCount,
  reqTime,
  setNotifSeen
} from "./notifications";
import { openRequestModal } from "./requests";
import { bookById, pagerHtml, renderBooks } from "./shelf";
import { appState } from "./state";
import { closeReportsForBook, markReportsSeenByOwner, reportFoldHtml } from "./reports";
import { applyStatusChange } from "./status";
import { closeModal, openModal, showToast } from "./ui";
import {
  escapeHtml,
  exactTime,
  fillTemplate,
  isOffline,
  saveErrorText,
  timeAgo,
  toMillisOrNull,
  withTimeout
} from "./util";

// ---------- My page ----------
export function openMyPage(tab, focusBookId = "") {
  if (!currentMember) {
    openModal("login-modal");
    return;
  }
  // My books starts again from the first page, or from the page that holds
  // the book the member came for ("Manage in My page" on a shelf card).
  myPages.books = myPages.reqs = myPages.favs = 1;
  appState.notifSeenBefore = getNotifSeen();
  confirmDeleteId = "";
  appState.confirmCancelId = "";
  emailAskBookId = "";
  appState.myTab = MY_TABS.includes(tab) ? tab : tab ? "notifications" : newNotificationCount() > 0 ? "notifications" : "books";
  openModal("my-page-modal");
  showMyTab(appState.myTab, focusBookId);
}

const MY_TABS = ["notifications", "books", "requests", "favorites"];

// Switch tab; with a book, open the page of the list that holds it, scroll
// to it and highlight it for a moment (a shelf card's "Manage in My page",
// or "Progress" on a notification about a book I asked for).
function showMyTab(tab, focusBookId = "") {
  appState.myTab = tab;
  const id = String(focusBookId || "");
  if (id && tab === "books") {
    const idx = myBooksSorted().findIndex((b) => String(b.id) === id);
    if (idx >= 0) myPages.books = Math.floor(idx / MY_PAGE_SIZE) + 1;
  } else if (id && tab === "requests") {
    const idx = myRequestsSorted().findIndex((x) => String(x.r.bookId) === id);
    if (idx >= 0) myPages.reqs = Math.floor(idx / MY_PAGE_SIZE) + 1;
  }
  myFocusId = id;
  clearTimeout(myFocusTimer);
  // A new tab starts at the top of the (scrolling) panel.
  const panel = document.getElementById("my-panel");
  if (panel) panel.scrollTop = 0;
  renderMyPage();
  if (!id) return;
  focusedMyCard()?.scrollIntoView?.({ block: "center" });
  myFocusTimer = setTimeout(() => {
    myFocusId = "";
    focusedMyCard()?.classList.remove("is-focus");
  }, 2400);
}

// The highlighted card (kept through re-renders while the history loads).
let myFocusId = "";
let myFocusTimer;
function focusedMyCard() {
  if (!myFocusId) return null;
  return [...document.querySelectorAll("#my-panel [data-my-book], #my-panel [data-my-req]")].find(
    (x) => (x.dataset.myBook || x.dataset.myReq) === myFocusId
  );
}

export function setMyTab(tab) {
  showMyTab(tab);
}

function isMyPageOpen() {
  const el = document.getElementById("my-page-modal");
  return Boolean(el && !el.classList.contains("hidden"));
}

export function myBooks() {
  return appState.books.filter((b) => memberData.bookIds.has(String(b.id)));
}

// My books, a page at a time: books that need the member (asked for, then
// lent out) first, then Available ones, newest first within each group.
// My page lists (My books, My requests, Favourites): 6 a page, with page
// numbers when there are more than 6.
const MY_PAGE_SIZE = 6;
export const myPages = { books: 1, reqs: 1, favs: 1 };

// This page of a My page list, and its page numbers (empty for one page).
export function myPageSlice(key, all) {
  const total = Math.ceil(all.length / MY_PAGE_SIZE);
  myPages[key] = Math.min(Math.max(1, myPages[key]), Math.max(1, total));
  const p = myPages[key];
  return {
    list: all.slice((p - 1) * MY_PAGE_SIZE, p * MY_PAGE_SIZE),
    pager: total > 1 ? `<div class="mt-5 text-center">${pagerHtml(key, p, total, all.length, MY_PAGE_SIZE)}</div>` : ""
  };
}
const MY_BOOKS_ORDER = { Requested: 0, Borrowed: 1 };
function myBooksSorted() {
  return myBooks()
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (MY_BOOKS_ORDER[x.b.status] ?? 2) - (MY_BOOKS_ORDER[y.b.status] ?? 2) || x.i - y.i)
    .map((x) => x.b);
}

// One entry per book I asked for: my latest request for it.
export function myBorrowing() {
  const latest = new Map();
  for (const r of memberData.myRequests) {
    const prev = latest.get(String(r.bookId));
    if (!prev || reqTime(r) > reqTime(prev)) latest.set(String(r.bookId), r);
  }
  // Cancelled or taken off the list (My requests): the book is gone from both
  // My requests and my notifications.
  return [...latest.values()].filter((r) => !r.cancelledAt).sort((a, b) => reqTime(b) - reqTime(a));
}

export function latestRequestFor(bookId) {
  return memberData.ownerRequests
    .filter((r) => String(r.bookId) === String(bookId) && r.type !== "Waitlist" && !r.cancelledAt)
    .sort((a, b) => reqTime(b) - reqTime(a))[0];
}

export function statusLabel(status) {
  return status === "Available" ? t("status_available_label") : status === "Requested" ? t("status_requested_label") : t("status_borrowed_label");
}

// withStatus: false on a waitlist card (where the book is now is someone
// else's business; the member only needs to know they're waiting).
export function myBookHead(book, withWaitlist = true, withStatus = true) {
  const stamp = book.tier === "pass-along"
    ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
    : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;
  return `
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        ${stamp}
        <h4 class="book-title mt-1.5">${escapeHtml(book.title)}</h4>
        <p class="text-xs text-sepia mt-0.5">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)}${withStatus ? ` · ${escapeHtml(statusLabel(book.status))}` : ""}</p>
      </div>
      ${withWaitlist ? waitlistChip(book) : ""}
    </div>`;
}

// Members waiting for one of my books: each member's latest entry for the
// book is a waitlist entry (a later request of theirs takes them off).
// Owners see names only, so members are told apart by name.
function waitlistFor(bookId) {
  const latest = new Map();
  for (const r of memberData.ownerRequests) {
    if (String(r.bookId) !== String(bookId)) continue;
    const who = String(r.requesterName || r.id).trim().toLowerCase();
    const prev = latest.get(who);
    if (!prev || reqTime(r) > reqTime(prev)) latest.set(who, r);
  }
  // A member who left the waitlist (My requests) isn't waiting any more.
  return [...latest.values()].filter((r) => r.type === "Waitlist" && !r.cancelledAt);
}

function waitlistChip(book) {
  const list = waitlistFor(book.id);
  const names = list.map((r) => r.requesterName || t("member_fallback")).join(", ");
  return `<span class="my-waitlist${list.length ? " has-wait" : ""}" data-waitlist-count="${list.length}"${names ? ` title="${escapeHtml(names)}"` : ""}>${escapeHtml(fillTemplate(t("my_waitlist_count"), { n: String(list.length) }))}</span>`;
}

export function myActionBtn(action, bookId, labelKey, primary = false) {
  return `<button type="button" data-my-action="${action}" data-book-id="${escapeHtml(bookId)}" class="${primary ? "book-btn-primary" : "book-btn-secondary"} cursor-pointer">${escapeHtml(t(labelKey))}</button>`;
}

// Delete, at the bottom of each of my books. Only while the book is
// Available (nobody has asked for it or has it), and only after a second tap
// on "Yes, delete".
let confirmDeleteId = "";
function myDeleteHtml(book) {
  const id = String(book.id);
  if (book.status !== "Available") return ""; // Delete appears once it's Available again
  if (confirmDeleteId === id) {
    return `<div class="my-delete-row my-delete-confirm" role="alert">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t("my_delete_confirm"), { title: book.title }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          <button type="button" data-my-action="delete-yes" data-book-id="${escapeHtml(id)}" class="my-btn-danger cursor-pointer">${escapeHtml(t("my_delete_yes"))}</button>
          <button type="button" data-my-action="delete-cancel" data-book-id="${escapeHtml(id)}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("my_delete_cancel"))}</button>
        </div>
      </div>`;
  }
  return `<div class="my-delete-row"><button type="button" data-my-action="delete" data-book-id="${escapeHtml(id)}" class="my-btn-delete cursor-pointer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>${escapeHtml(t("my_delete_btn"))}</button></div>`;
}

// Removes my book from the shelf in one batch: the book, its private
// contacts record and its history, plus an entry in the organizer's
// Deleted Books log (the rules require all of these together).
async function deleteMyBook(book) {
  const id = String(book.id);
  const events = await withTimeout(getDocs(collection(db, "artifacts", appId, "public", "data", "books", id, "events")));
  const batch = writeBatch(db);
  batch.set(doc(db, "artifacts", appId, "public", "data", "deletions", `${id}_owner`), {
    bookId: id,
    title: book.storedTitle ?? book.title ?? "",
    author: book.author || "",
    tier: book.tier || "",
    owner: book.owner || "",
    ownerEmail: currentMember.email,
    ownerMemberId: currentMember.id,
    lastStatus: book.status || "",
    // For Undo on the admin page.
    city: book.city || "",
    genre: book.genre || "",
    note: book.note || "",
    createdAt: Number(book.createdAt) || 0,
    deletedVia: "My page",
    deletedBy: currentMember.id,
    // deletedAt (this device's clock) sorts the organizer's list; the time
    // shown is the server's, so a wrong phone clock can't block the delete.
    deletedAt: Date.now(),
    deletedAtServer: serverTimestamp()
  });
  events.forEach((d) => batch.delete(doc(db, "artifacts", appId, "public", "data", "books", id, "events", d.id)));
  batch.delete(doc(db, "artifacts", appId, "public", "data", "books", id));
  batch.delete(doc(db, "artifacts", appId, "public", "data", "book_contacts", id));
  await withTimeout(batch.commit());
}

function renderMyBooksPanel() {
  const all = myBooksSorted();
  // History is loaded only for the books on screen.
  const { list, pager } = myPageSlice("books", all);
  ensureEvents(list, renderMyPage);
  if (!all.length) {
    return `<div class="my-empty"><p>${escapeHtml(t("my_books_empty"))}</p>
      <button type="button" onclick="closeModal('my-page-modal'); openModal('add-book-modal')" class="btn btn-primary btn-sm mt-3 cursor-pointer">${escapeHtml(t("shelf_add_btn"))}</button></div>`;
  }
  return list
    .map((book) => {
      const id = String(book.id);
      const req = book.status !== "Available" ? latestRequestFor(id) : null;
      const reqInfo = req
        ? `<p class="text-[11px] text-ink mt-3">${escapeHtml(fillTemplate(t("my_requested_by"), { name: req.requesterName || t("member_fallback") }))}
${requesterEmail(req) ? ` · <a class="text-link" href="mailto:${escapeHtml(requesterEmail(req))}">${escapeHtml(requesterEmail(req))}</a>` : ""}</p>
           <p class="text-[11px] text-sepia mt-0.5">${escapeHtml(req.handoff || "")}${req.station ? ` · ${escapeHtml(req.station)}` : ""}</p>`
        : "";
      let actions = "";
      if (book.status === "Requested") {
        actions = myActionBtn("handed-over", id, "my_btn_handed_over", true) + myActionBtn("fell-through", id, "my_btn_fell_through");
      } else if (book.status === "Borrowed" && book.tier !== "pass-along") {
        actions = myActionBtn("returned", id, "my_btn_returned", true);
      } else if (book.status === "Borrowed" && myRequestOn(book) === "with_me") {
        // A Pass Along book passed to me: when I've finished, I put it back
        // on the shelf for the next reader.
        actions = myActionBtn("pass-on", id, "my_btn_pass_on", true);
      }
      return `
        <article class="my-card" data-my-book="${escapeHtml(id)}">
          ${myBookHead(book)}
          <div class="mt-3">${progressStepsHtml(book)}</div>
          ${reqInfo}
          ${actions ? `<div class="book-actions mt-3">${actions}</div>` : ""}
          ${myDeleteHtml(book)}
        </article>`;
    })
    .join("") + pager;
}

// When I said I emailed the requester of this request (a "contacted" step
// in the book's history after the request), or null.
export function contactedAtFor(bookId, req) {
  const after = reqTime(req);
  const hits = cachedEvents(bookId).filter((e) => e.type === "contacted" && e.at >= after).map((e) => e.at);
  return hits.length ? Math.max(...hits) : null;
}

// A ready-to-send email to the member who asked for my book.
function requesterMailto(book, req) {
  const vars = {
    name: req.requesterName || "",
    title: book.title || req.bookTitle || "",
    owner: currentMember?.name || currentMember?.id || "",
    handoff: req.handoff || "",
    station: req.station && req.station !== "Japan Post Mail" ? ` (${req.station})` : ""
  };
  return `mailto:${encodeURIComponent(requesterEmail(req))}?subject=${encodeURIComponent(fillTemplate(t("mail_req_subject"), vars))}&body=${encodeURIComponent(fillTemplate(t("mail_req_body"), vars))}`;
}

let emailAskBookId = ""; // the book whose "Did you send it?" question is showing

// Request for my book: Email the requester, then confirm it was sent.
function requestNotificationActions(n) {
  const book = n.book;
  const req = n.request;
  // Only while the book is still mine (a Pass Along book I passed on isn't).
  if (n.kind !== "request" || !book || !req || !memberData.bookIds.has(String(book.id))) return "";
  const latest = latestRequestFor(book.id);
  if (book.status !== "Requested" || !latest || latest.id !== req.id) return "";
  const id = escapeHtml(String(book.id));
  // Open the book in My books, where it can be marked handed over.
  const openBook = `<button type="button" data-my-action="open-my-book" data-book-id="${id}" class="book-btn-link cursor-pointer">${escapeHtml(t("my_open_in_books"))} →</button>`;
  const contactedAt = contactedAtFor(book.id, req);
  if (contactedAt) {
    return `<p class="text-[11px] text-ink mt-2">✓ ${escapeHtml(fillTemplate(t("my_contacted_done"), { name: req.requesterName || t("member_fallback"), when: timeAgo(contactedAt) }))}</p>
      <div class="mt-1.5">${openBook}</div>`;
  }
  if (emailAskBookId === String(book.id)) {
    return `<div class="my-ask mt-2" role="group">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t("my_email_ask"), { name: req.requesterName || t("member_fallback") }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          ${myActionBtn("email-sent", book.id, "my_email_yes", true)}
          ${myActionBtn("email-not-yet", book.id, "my_email_not_yet")}
        </div>
        <p class="text-[11px] text-sepia mt-1.5">${escapeHtml(t("my_email_note"))}</p>
      </div>`;
  }
  // The requester's email is readable only while their request is live; it
  // loads just after the request shows up.
  if (!requesterEmail(req)) return `<div class="mt-2">${openBook}</div>`;
  return `<div class="flex flex-wrap items-center gap-3 mt-2">
      <a href="${escapeHtml(requesterMailto(book, req))}" data-my-action="email" data-book-id="${id}" class="book-btn-primary my-email-btn cursor-pointer">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>${escapeHtml(fillTemplate(t("my_email_btn"), { name: req.requesterName || t("member_fallback") }))}</a>
      ${openBook}
    </div>`;
}

// "Did you hand it over?" (after emailing) and status checks a member asked
// for: buttons that update the book and its history.
function statusNotificationActions(n) {
  const book = n.book;
  if (!book || !memberData.bookIds.has(String(book.id))) return "";
  const id = String(book.id);
  if (n.kind === "handover_check") {
    return `<div class="book-actions mt-2">${myActionBtn("handed-over", id, "my_btn_handed_over", true)}${myActionBtn("fell-through", id, "my_btn_fell_through")}</div>`;
  }
  if (n.kind !== "checkin") return "";
  return checkinStatusHtml(n, book, id) + (n.report ? reportFoldHtml([n.report], "owner", `notif-${n.report.id}`, "rep_conversation") : "");
}

function checkinStatusHtml(n, book, id) {
  // Done once the book changed, or I confirmed it, after the check was asked for.
  const changedAt = toMillisOrNull(book.lastEventAt) || 0;
  const confirmedAt = Math.max(0, ...cachedEvents(id).filter((e) => e.type === "confirmed").map((e) => e.at));
  if (Math.max(changedAt, confirmedAt) > n.at) {
    return `<p class="text-[11px] text-ink mt-2">✓ ${escapeHtml(fillTemplate(t("my_checkin_done"), { status: statusLabel(book.status) }))}</p>`;
  }
  let btns = "";
  if (book.status === "Requested") {
    btns = myActionBtn("handed-over", id, "my_btn_handed_over", true) + myActionBtn("fell-through", id, "my_btn_fell_through");
  } else if (book.status === "Borrowed" && book.tier !== "pass-along") {
    btns = myActionBtn("returned", id, "my_btn_returned", true) + myActionBtn("confirm-still", id, "my_btn_still_borrowed");
  } else if (book.status === "Borrowed") {
    btns = myActionBtn("confirm-still", id, "my_btn_still_with_reader", true);
  } else {
    btns = myActionBtn("confirm-still", id, "my_btn_still_available", true);
  }
  return `<p class="text-[11px] text-sepia mt-2">${escapeHtml(fillTemplate(t("my_checkin_now"), { status: statusLabel(book.status) }))}</p>
    <div class="book-actions mt-2">${btns}</div>`;
}

// Books I asked for: a link to their progress, and for a Pass Along book I
// received, the button to pass it on (I then hold it).
function notificationActions(n) {
  if (n.kind === "request") return requestNotificationActions(n);
  if (n.kind === "handover_check" || n.kind === "checkin") return statusNotificationActions(n);
  // About my status message: open it under the book in Requests.
  if (n.kind === "report_reply" || n.kind === "report_resolved" || n.kind === "report_fixed_mine") {
    return `<div class="book-actions mt-2">${myActionBtn("my-req", n.bookId, "rep_btn_open")}</div>`;
  }
  if (!n.kind.startsWith("my_") || !n.book) return "";
  if (n.kind === "my_waitlist_available" && n.book.status === "Available") {
    return `<div class="flex flex-wrap items-center gap-3 mt-2">
        ${myActionBtn("request-now", n.bookId, "my_btn_request_now", true)}
        <button type="button" data-my-action="my-req" data-book-id="${escapeHtml(n.bookId)}" class="book-btn-link cursor-pointer">${escapeHtml(t("progress_btn"))} →</button>
      </div>`;
  }
  const id = escapeHtml(n.bookId);
  const latestForBook = myNotifications().find((x) => x.bookId === n.bookId && x.kind.startsWith("my_"));
  const passOn =
    latestForBook?.kind === n.kind && latestForBook?.at === n.at && n.kind === "my_handed_over" && n.book.tier === "pass-along" && n.book.status === "Borrowed"
      ? myActionBtn("pass-on", n.bookId, "my_btn_pass_on", true)
      : "";
  return `<div class="flex flex-wrap items-center gap-3 mt-2">
      ${passOn}
      <button type="button" data-my-action="my-req" data-book-id="${id}" class="book-btn-link cursor-pointer">${escapeHtml(t("progress_btn"))} →</button>
    </div>`;
}

// Favourites: the books I starred that are still on the shelf, newest star
// first, each with Request (or Waitlist) and Remove.
function myFavoriteBooks() {
  return [...memberData.favorites.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => bookById(id))
    .filter(Boolean);
}

function renderFavoritesPanel() {
  const all = myFavoriteBooks();
  if (!all.length) return `<div class="my-empty"><p>${escapeHtml(t("my_fav_empty"))}</p></div>`;
  const { list, pager } = myPageSlice("favs", all);
  return list
    .map((book) => {
      const id = String(book.id);
      const stamp = book.tier === "pass-along"
        ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
        : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;
      return `
        <article class="my-card" data-my-fav="${escapeHtml(id)}">
          ${stamp}
          <h4 class="book-title mt-1.5">${escapeHtml(book.title)}</h4>
          <p class="text-xs text-sepia mt-0.5">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)} · ${escapeHtml(statusLabel(book.status))}</p>
          <p class="text-xs text-sepia mt-0.5">${escapeHtml(book.city)} · ${escapeHtml(t("card_shared_by"))} <span class="text-ink">${escapeHtml(book.owner)}</span></p>
          <div class="book-actions mt-3">${myActionBtn("unfav", id, "fav_remove")}</div>
        </article>`;
    })
    .join("") + pager;
}

function renderNotificationsPanel() {
  const items = myNotifications();
  // History is needed only for my books a notification is about (emailed the
  // requester, status checks) and for books that are asked for.
  const notifIds = new Set(items.map((n) => String(n.bookId)));
  // Opening the list counts as "seen" for status messages about my books (the member sees a reply is coming).
  markReportsSeenByOwner(items.filter((n) => n.kind === "checkin" && n.report).map((n) => n.report));
  ensureEvents(myBooks().filter((b) => b.status === "Requested" || notifIds.has(String(b.id))), renderMyPage);
  if (!items.length) return `<div class="my-empty"><p>${escapeHtml(t("my_notif_empty"))}</p></div>`;
  // All notifications, newest first, in their own scroll area so the tabs stay in view.
  return `<p class="text-[11px] text-sepia mb-3">${escapeHtml(t("my_notif_email_note"))} ${escapeHtml(fillTemplate(t("my_notif_count"), { n: String(items.length) }))}</p><ul class="my-notifs my-notifs-scroll" tabindex="0" aria-label="${escapeHtml(t("my_tab_notifications"))}">${items
    .map((n) => {
      const isNew = isNewNotification(n, appState.notifSeenBefore);
      const whoName = n.who === "owner" ? t("rep_owner") : n.who === "admin" ? t("rep_admin") : "";
      const title = fillTemplate(t(`my_notif_${n.kind}`), { name: n.request?.requesterName || t("member_fallback"), title: n.title || "", owner: n.book?.owner || "", who: whoName, status: n.report?.fixedStatus ? statusLabel(n.report.fixedStatus) : "" });
      const r = n.followUp ? null : n.request;
      const details = r
        ? `<p class="text-[11px] text-sepia mt-0.5">${[r.handoff, r.station, requesterEmail(r)].filter(Boolean).map((x) => escapeHtml(x)).join(" · ")}</p>`
        : "";
      return `<li class="${isNew ? "is-new" : ""}">
          <div class="flex items-start justify-between gap-3">
            <p class="text-xs text-ink font-medium">${escapeHtml(title)}</p>
            ${isNew ? `<span class="my-new">${escapeHtml(t("my_notif_new"))}</span>` : ""}
          </div>
          ${details}
          ${n.note ? `<p class="text-[11px] text-ink mt-0.5">“${escapeHtml(n.note)}”</p>` : ""}
          <p class="text-[11px] text-sepia mt-0.5" title="${escapeHtml(exactTime(n.at))}">${escapeHtml(timeAgo(n.at))}</p>
          ${notificationActions(n)}
        </li>`;
    })
    .join("")}</ul>`;
}

export function renderMyPage() {
  if (!isMyPageOpen() || !currentMember) return;
  document.getElementById("my-name").textContent = currentMember.name || currentMember.id;
  document.getElementById("my-id").textContent = currentMember.id;
  const count = myNotifications().filter((n) => isNewNotification(n, appState.notifSeenBefore)).length;
  document.querySelectorAll("[data-my-tab]").forEach((btn) => {
    const active = btn.dataset.myTab === appState.myTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  const badge = document.getElementById("my-notif-count");
  if (badge) {
    badge.textContent = String(count);
    badge.classList.toggle("hidden", count === 0);
  }
  // How many books on each of the other tabs (once the lists have loaded).
  const tabCounts = { "my-books-count": myBooks().length, "my-req-count": myRequestsSorted().length, "my-fav-count": myFavoriteBooks().length };
  for (const [id, n] of Object.entries(tabCounts)) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = String(n);
    el.classList.toggle("hidden", !memberData.loaded || n === 0);
  }
  const panel = document.getElementById("my-panel");
  if (!panel) return;
  if (!memberData.loaded) {
    panel.innerHTML = `<p class="text-xs text-sepia">${escapeHtml(t("my_loading"))}</p>`;
    return;
  }
  panel.innerHTML =
    appState.myTab === "books" ? renderMyBooksPanel()
    : appState.myTab === "requests" ? renderMyRequestsPanel()
    : appState.myTab === "favorites" ? renderFavoritesPanel()
    : renderNotificationsPanel();
  focusedMyCard()?.classList.add("is-focus");
  if (appState.myTab === "notifications") {
    // Seen: clear the header badge (the "New" labels stay while the page is open).
    setNotifSeen(Date.now());
    renderMemberNav();
  }
}

// A save was refused. If this device's login has run out (30 days), log out
// and show the login screen; returns true then. Otherwise the login is fine
// and the refusal had another reason (e.g. the book changed meanwhile).
export async function loginExpired() {
  await loadMemberSession();
  if (currentMember) return false;
  openModal("login-modal");
  return true;
}

// Buttons on My page: the logged-in member changes a book's status.
export async function onMyPageAction(action, bookId) {
  if (action === "open-my-book") {
    showMyTab("books", bookId);
    return;
  }
  if (action === "return-it") {
    await tellOwnerReturned(bookId);
    return;
  }
  if (action === "my-req") {
    showMyTab("requests", bookId);
    return;
  }
  if (action === "req-cancel" || action === "req-cancel-no") {
    appState.confirmCancelId = action === "req-cancel" ? String(bookId) : "";
    renderMyPage();
    return;
  }
  if (action === "req-cancel-yes") {
    await cancelMyRequest(bookId);
    return;
  }
  const book = bookById(bookId);
  if (!book || !currentMember) return;
  if (action === "progress") {
    closeModal("my-page-modal");
    openProgressModal(bookId);
    return;
  }
  if (action === "unfav") {
    toggleFavorite(bookId);
    return;
  }
  if (action === "request-now") {
    closeModal("my-page-modal");
    openRequestModal(bookId);
    return;
  }
  if (action === "email" || action === "email-not-yet") {
    // The mail app opens from the link itself; then ask whether it was sent.
    emailAskBookId = action === "email" ? String(bookId) : "";
    setTimeout(renderMyPage, 0);
    return;
  }
  if (action === "email-sent" || action === "confirm-still") {
    if (isOffline()) {
      showToast(t("my_err_title"), t("err_offline"));
      return;
    }
    const type = action === "email-sent" ? "contacted" : "confirmed";
    document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
    try {
      const batch = writeBatch(db);
      addBookEvent(batch, bookId, type);
      await withTimeout(batch.commit());
    } catch (err) {
      console.error("Book step save error:", err?.code, err?.message, err);
      document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
      const denied = err?.code === "permission-denied";
      const expired = denied && (await loginExpired());
      showToast(t("my_err_title"), expired ? t("my_err_relogin") : denied ? t("my_err_denied") : saveErrorText(err));
      return;
    }
    // The book itself doesn't change, so add the step to the loaded history.
    const cached = eventCache.get(String(bookId));
    if (cached) cached.events = [...cached.events, { type, at: Date.now() }];
    else eventCache.set(String(bookId), { stamp: eventStamp(book), events: [{ type, at: Date.now() }], loading: false });
    emailAskBookId = "";
    renderMyPage();
    showToast(
      t(type === "contacted" ? "my_contacted_title" : "my_confirmed_title"),
      fillTemplate(t(type === "contacted" ? "my_contacted_msg" : "my_confirmed_msg"), { title: book.title, status: statusLabel(book.status) })
    );
    return;
  }
  if (action === "delete" || action === "delete-cancel") {
    confirmDeleteId = action === "delete" ? String(bookId) : "";
    renderMyPage();
    return;
  }
  if (action === "delete-yes") {
    if (isOffline()) {
      showToast(t("my_delete_err_title"), t("err_offline"));
      return;
    }
    document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
    try {
      await deleteMyBook(book);
    } catch (err) {
      console.error("Delete my book error:", err?.code, err?.message, err);
      document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
      const denied = err?.code === "permission-denied";
      const expired = denied && (await loginExpired());
      showToast(t("my_delete_err_title"), expired ? t("my_err_relogin") : denied ? t("my_delete_err_denied") : saveErrorText(err));
      return;
    }
    confirmDeleteId = "";
    appState.books = appState.books.filter((b) => String(b.id) !== String(bookId));
    memberData.bookIds.delete(String(bookId));
    renderBooks();
    renderMyPage();
    showToast(t("my_delete_done_title"), fillTemplate(t("my_delete_done_msg"), { title: book.title }));
    return;
  }
  const map = {
    "handed-over": { action: "mark-borrowed", recipientEmail: requesterEmail(latestRequestFor(bookId)), handoverRequestId: latestRequestFor(bookId)?.id || "" },
    "fell-through": { action: "mark-available" },
    returned: { action: "mark-available" },
    "pass-on": { action: "mark-available" }
  }[action];
  if (!map) return;
  if (isOffline()) {
    showToast(t("my_err_title"), t("err_offline"));
    return;
  }
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
  const result = await applyStatusChange({
    book,
    action: map.action,
    member: currentMember,
    recipientEmail: map.recipientEmail || "",
    handoverRequestId: map.handoverRequestId || "",
    // Arrives a moment later, once the mail helper has sent the emails.
    onWaitlistEmailed: (n) => showToast(t("my_status_updated"), fillTemplate(t("my_waitlist_emailed"), { n: String(n) }))
  });
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
  if (!result.ok) {
    const denied = result.err?.code === "permission-denied";
    const expired = denied && (await loginExpired());
    const msg =
      result.error === "lend_owner_only" ? t("conf_err_lend_owner_only")
      : result.error === "same_status" ? fillTemplate(t("conf_err_same_status"), { status: statusLabel(book.status) })
      : expired ? t("my_err_relogin")
      : denied ? t("my_err_denied")
      : result.error === "connection" ? t("err_connection")
      : saveErrorText(result.err);
    showToast(t("my_err_title"), msg);
    return;
  }
  showToast(
    t("my_status_updated"),
    fillTemplate(t("my_updated_msg"), { title: book.title, status: statusLabel(book.status) })
  );
  // The status changed, so the book's open status messages are dealt with:
  // close them (the member sees "Fixed" and gets a notification).
  if (memberData.bookIds.has(String(bookId))) {
    closeReportsForBook(
      [...memberData.ownerReports.values()].filter((r) => String(r.bookId) === String(bookId) && r.state !== "resolved")
    );
  }
}

