// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// My page: notifications, conversations, my books, requests and the actions on them.

import { collection, doc, getDocs, serverTimestamp, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import {
  addBookEvent,
  cachedEvents,
  ensureEvents,
  eventCache,
  eventStamp,
  historyLoaded,
  openProgressModal,
  progressStepsHtml,
  roundSteps
} from "./history";
import { handoffLabel, t } from "./i18n";
import { renderMemberNav } from "./login";
import { currentMember, heldForRequest, loadMemberSession, memberData, requesterEmail } from "./member";
import { cancelMyRequest, handedToMe, myRequestCardsSorted, renderMyRequestsPanel, tellOwnerReturned } from "./myrequests";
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
import { MY_PAGE_PATH, showSiteRoute } from "./siteRoutes";
import { afterMessagesRender, canMessageOwner, conversationButtonHtml, deletedByMe, myChatIdFor, openConversation, renderMessagesPanel, unreadChatCount } from "./chat";
import { applyStatusChange } from "./status";
import { openModal, showToast } from "./ui";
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
const MY_TABS = ["notifications", "books", "requests", "messages"];

export function syncMyPageRoute() {
  if (isMyPageOpen() && appState.memberChecked && !currentMember) {
    history.replaceState(null, "", "/");
  }
  showSiteRoute();
  if (isMyPageOpen()) {
    if (currentMember && appState.memberChecked) openMyPage();
    else renderMyPage();
  }
}

export function closeMyPage() {
  if (!isMyPageOpen()) return;
  history.pushState(null, "", "/");
  syncMyPageRoute();
}

export function openMyPage(tab, focusBookId = "") {
  if (!currentMember) {
    openModal("login-modal");
    return;
  }
  // My books starts again from the first page, or from the page that holds
  // the book the member came for ("Manage in My page" on a shelf card).
  myPages.books = myPages.reqs = 1;
  appState.notifSeenBefore = getNotifSeen();
  confirmDeleteId = "";
  appState.confirmCancelId = "";
  appState.openChatId = ""; // the chat list (a chat opens from its button)
  const alreadyOpen = isMyPageOpen();
  const requestedTab = tab || (alreadyOpen ? new URLSearchParams(location.search).get("tab") : "");
  appState.myTab = MY_TABS.includes(requestedTab)
    ? requestedTab
    : requestedTab ? "notifications"
    : newNotificationCount() > 0 ? "notifications"
    : unreadChatCount() > 0 ? "messages"
    : "books";
  if (!alreadyOpen) {
    history.pushState(null, "", MY_PAGE_PATH);
    showSiteRoute();
    document.getElementById("my-page-title")?.focus();
  }
  showMyTab(appState.myTab, focusBookId);
}

// Switch tab; with a book, open the page of the list that holds it, scroll
// to it and highlight it for a moment (a shelf card's "Manage in My page",
// or "Progress" on a notification about a book I asked for).
function showMyTab(tab, focusBookId = "", requestId = "") {
  // Another tab closes the open chat.
  if (tab !== appState.myTab) appState.openChatId = "";
  appState.myTab = tab;
  if (isMyPageOpen()) history.replaceState(null, "", `${MY_PAGE_PATH}?tab=${tab}`);
  const id = String(focusBookId || "");
  myFocusRequestId = String(requestId || "");
  if (id && tab === "books") {
    const idx = myBooksSorted().findIndex((b) => String(b.id) === id);
    if (idx >= 0) {
      myPages.books = Math.floor(idx / MY_PAGE_SIZE) + 1;
      appState.collapsedBookIds.delete(id);
    }
  } else if ((id || myFocusRequestId) && tab === "requests") {
    const requests = myRequestCardsSorted();
    const idx = requests.findIndex(({ r }) => myFocusRequestId ? String(r.id) === myFocusRequestId : String(r.bookId) === id);
    if (idx >= 0) {
      myPages.reqs = Math.floor(idx / MY_PAGE_SIZE) + 1;
      myFocusRequestId = String(requests[idx].r.id);
      appState.expandedRequestIds.add(myFocusRequestId);
    }
  }
  myFocusId = id;
  clearTimeout(myFocusTimer);
  renderMyPage();
  if (!id && !myFocusRequestId) return;
  focusedMyCard()?.scrollIntoView?.({ block: "center" });
  myFocusTimer = setTimeout(() => {
    focusedMyCard()?.classList.remove("is-focus");
    myFocusId = "";
    myFocusRequestId = "";
  }, 2400);
}

// The highlighted card (kept through re-renders while the history loads).
let myFocusId = "";
let myFocusRequestId = "";
let myFocusTimer;
function focusedMyCard() {
  if (myFocusRequestId) {
    return [...document.querySelectorAll("#my-panel [data-my-req]")].find((card) => card.dataset.requestId === myFocusRequestId);
  }
  if (!myFocusId) return null;
  return [...document.querySelectorAll("#my-panel [data-my-book], #my-panel [data-my-req]")].find(
    (x) => (x.dataset.myBook || x.dataset.myReq) === myFocusId
  );
}

export function setMyTab(tab) {
  if (tab === "messages") appState.openChatId = "";
  showMyTab(tab);
}

function isMyPageOpen() {
  return location.pathname === MY_PAGE_PATH;
}

export function myBooks() {
  return appState.books.filter((b) => memberData.bookIds.has(String(b.id)));
}

// My books, a page at a time: books that need the member (asked for, then
// lent out) first, then Available ones, newest first within each group.
// My page lists (My books, My requests, Favourites): 6 a page, with page
// numbers when there are more than 6.
const MY_PAGE_SIZE = 6;
export const myPages = { books: 1, reqs: 1 };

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

export function myBookHead(book, { showWaitlist = true, showStatus = true } = {}) {
  const stamp = !book.tier ? "" : book.tier === "pass-along"
    ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
    : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;
  const details = [
    book.author && `${t("card_by")} ${book.author}`,
    showStatus && book.status && statusLabel(book.status)
  ].filter(Boolean).join(" · ");
  return `
    <span class="flex flex-1 items-start justify-between gap-3 min-w-0">
      <span class="min-w-0">
        ${stamp}
        <span class="book-title block mt-1.5">${escapeHtml(book.title)}</span>
        ${details ? `<span class="block text-xs text-sepia mt-0.5">${escapeHtml(details)}</span>` : ""}
      </span>
      ${showWaitlist ? waitlistChip(book) : ""}
    </span>`;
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
      <button type="button" onclick="openModal('add-book-modal')" class="btn btn-primary btn-sm mt-3 cursor-pointer">${escapeHtml(t("shelf_add_btn"))}</button></div>`;
  }
  return list
    .map((book) => {
      const id = String(book.id);
      const req = book.status !== "Available" ? latestRequestFor(id) : null;
      // Who asked for it, with Message beside it (not for my own request:
      // a Pass Along book that came to me).
      const mineReq = req && memberData.myRequests.some((r) => String(r.id) === String(req.id));
      const reqInfo = req
        ? `<div class="my-req-info mt-3">
            <div class="min-w-0">
              <p class="text-[11px] text-ink">${escapeHtml(fillTemplate(t("my_requested_by"), { name: req.requesterName || t("member_fallback") }))}</p>
              <p class="text-[11px] text-sepia mt-0.5">${escapeHtml(handoffLabel(req.handoff) || "")}${req.station ? ` · ${escapeHtml(req.station)}` : ""}</p>
            </div>
            ${mineReq ? "" : messageBtnHtml(req)}
          </div>`
        : "";
      let actions = "";
      if (book.status === "Requested") {
        actions = myActionBtn("handed-over", id, "my_btn_handed_over", true) + myActionBtn("fell-through", id, "my_btn_fell_through");
      } else if (book.status === "Borrowed" && book.tier !== "pass-along") {
        actions = myActionBtn("returned", id, "my_btn_returned", true);
      } else if (book.status === "Borrowed" && handedToMe(book)) {
        // A Pass Along book passed to me: when I've finished, I put it back
        // on the shelf for the next reader.
        actions = myActionBtn("pass-on", id, "my_btn_pass_on", true);
      }
      return `
        <details class="my-card" data-my-book="${escapeHtml(id)}"${appState.collapsedBookIds.has(id) ? "" : " open"}>
          <summary class="my-request-summary">${myBookHead(book)}</summary>
          <div class="mt-3">${progressStepsHtml(book)}</div>
          ${reqInfo}
          ${actions ? `<div class="book-actions mt-3">${actions}</div>` : ""}
          ${myDeleteHtml(book)}
        </details>`;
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

// Request for my book: message the requester (Conversations).
function requestNotificationActions(n, message = "", after = "") {
  const book = n.book;
  const req = n.request;
  const onlyMessage = message || after ? `<div class="flex flex-wrap items-center gap-2">${message}${after}</div>` : "";
  // Only while the book is still mine (a Pass Along book I passed on isn't).
  if (n.kind !== "request" || !book || !req || !memberData.bookIds.has(String(book.id))) return onlyMessage;
  const latest = latestRequestFor(book.id);
  if (book.status !== "Requested" || !latest || latest.id !== req.id) return onlyMessage;
  const id = escapeHtml(String(book.id));
  // Open the book in My books, where it can be marked handed over.
  const openBook = notifIconBtn(`data-my-action="open-my-book" data-book-id="${id}"`, "my_tab_books", BOOK_ICON);
  const contactedAt = contactedAtFor(book.id, req);
  if (contactedAt) {
    return `<p class="text-[11px] text-ink mt-2">✓ ${escapeHtml(fillTemplate(t("my_contacted_done"), { name: req.requesterName || t("member_fallback"), when: timeAgo(contactedAt) }))}</p>
      <div class="flex flex-wrap items-center gap-3 mt-1.5">${message}${openBook}${after}</div>`;
  }
  return `<div class="flex flex-wrap items-center gap-3 mt-2">
      ${message}
      ${openBook}
      ${after}
    </div>`;
}

// The conversation about this request (empty until someone writes).

// "Did you hand it over?" (after messaging the requester) and status checks a member asked
// for: buttons that update the book and its history.
function messageBtnHtml(req) {
  const chat = memberData.chats.get(String(req.id));
  return conversationButtonHtml("owner", req.id, chat);
}
function statusNotificationActions(n, message = "", after = "") {
  const book = n.book;
  const onlyMessage = message || after ? `<div class="flex flex-wrap items-center gap-2">${message}${after}</div>` : "";
  if (!book || !memberData.bookIds.has(String(book.id))) return onlyMessage;
  const id = String(book.id);
  if (n.kind === "handover_check") {
    return `<div class="book-actions mt-2">${myActionBtn("handed-over", id, "my_btn_handed_over", true)}${myActionBtn("fell-through", id, "my_btn_fell_through")}${message}${after}</div>`;
  }
  return onlyMessage;
}

// Books I asked for: a link to their progress, and for a Pass Along book I
// received, the button to pass it on (I then hold it).
// The chat icon on a notification, whenever its conversation can be opened:
// still open (I may write), or finished but with messages to read.
function notifChatBtn(n) {
  // A chat I deleted, with nothing said since: no icon (it comes back with a new message).
  const chatOf = String(n.request && !n.own ? n.request.id : n.requestId || "");
  if (chatOf && deletedByMe(memberData.chats.get(chatOf))) return "";
  if (n.request && !n.own) {
    // About my book: the chat with this requester.
    const req = n.request;
    const chat = memberData.chats.get(String(req.id));
    const open = !req.cancelledAt && n.book && memberData.bookIds.has(String(n.book.id));
    return chat || open ? conversationButtonHtml("owner", req.id, chat, "", "chat_icon") : "";
  }
  // About a book I asked for: my chat with its owner.
  const requestId = String(n.requestId || "");
  if (!requestId) return "";
  const chat = memberData.chats.get(requestId);
  return chat || (requestId === myChatIdFor(n.bookId) && n.book && canMessageOwner(n.book))
    ? conversationButtonHtml("request", n.bookId, chat, requestId, "chat_icon")
    : "";
}

function notificationActions(n) {
  const message = notifChatBtn(n);
  // About my book: the requester's card in Requests (incoming requests are listed there).
  if (n.request && !n.own) {
    const toRequests = notifIconBtn(`data-my-action="my-req" data-book-id="${escapeHtml(String(n.bookId))}" data-request-id="${escapeHtml(String(n.request.id))}"`, "my_tab_requests", REQUESTS_ICON);
    if (n.kind === "request") return requestNotificationActions(n, message, toRequests);
    if (n.kind === "handover_check") return statusNotificationActions(n, message, toRequests);
    return `<div class="flex flex-wrap items-center gap-2">${message}${toRequests}</div>`;
  }
  if (n.kind === "request") return requestNotificationActions(n, message);
  if (n.kind === "handover_check") return statusNotificationActions(n, message);
  if (!n.kind.startsWith("my_") || !n.book) return message ? `<div class="flex flex-wrap items-center gap-2">${message}</div>` : "";
  const progress = notifIconBtn(`data-my-action="my-req" data-book-id="${escapeHtml(n.bookId)}" data-request-id="${escapeHtml(String(n.requestId || ""))}"`, "my_tab_requests", REQUESTS_ICON);
  if (n.kind === "my_waitlist_available" && n.book.status === "Available") {
    return `<div class="flex flex-wrap items-center gap-2">
        ${myActionBtn("request-now", n.bookId, "my_btn_request_now", true)}
        ${message}
        ${progress}
      </div>`;
  }
  const latestForBook = myNotifications().find((x) => x.bookId === n.bookId && x.kind.startsWith("my_"));
  const passOn =
    latestForBook?.kind === n.kind && latestForBook?.at === n.at && n.kind === "my_handed_over" && n.book.tier === "pass-along" && n.book.status === "Borrowed" && handedToMe(n.book)
      ? myActionBtn("pass-on", n.bookId, "my_btn_pass_on", true)
      : "";
  return `<div class="flex flex-wrap items-center gap-2">
      ${passOn}
      ${message}
      ${progress}
    </div>`;
}

// Notification buttons that open a My page tab: the tab's own icon, its name
// on hover (and for screen readers).
const tabIcon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const BOOK_ICON = tabIcon('<path d="M4 19.5V5a2 2 0 0 1 2-2h13v16H6.5A2.5 2.5 0 0 0 4 21.5v-2z"/><path d="M8 7h7"/>');
const REQUESTS_ICON = tabIcon('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>');
function notifIconBtn(attrs, labelKey, icon) {
  const label = escapeHtml(t(labelKey));
  return `<button type="button" ${attrs} class="notif-icon-btn cursor-pointer" aria-label="${label}">${icon}</button>`;
}

// Notifications: each one has a bell icon.
const BELL_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`;

// Filters above the notifications: All, Unread, and three kinds.
const NOTIF_KINDS = {
  requests: new Set(["request", "request_cancelled", "my_request", "my_available"]),
  handovers: new Set(["handover_check", "my_handed_over", "my_returned"]),
  waitlist: new Set(["waitlist", "my_waitlist", "my_waitlist_available", "my_waitlist_missed"])
};
const notifIsNew = (n) => isNewNotification(n, appState.notifSeenBefore);
export const NOTIF_FILTERS = {
  all: () => true,
  unread: notifIsNew,
  requests: (n) => NOTIF_KINDS.requests.has(n.kind),
  handovers: (n) => NOTIF_KINDS.handovers.has(n.kind),
  waitlist: (n) => NOTIF_KINDS.waitlist.has(n.kind)
};
const notifFilter = () => (NOTIF_FILTERS[appState.notifFilter] ? appState.notifFilter : "all");

function notifTitle(n) {
  return fillTemplate(t(`my_notif_${n.kind}`), { name: n.request?.requesterName || t("member_fallback"), title: n.title || "", owner: n.book?.owner || "" });
}

// Search: the book title and the other member in it (the requester on my
// books, the owner on books I asked for), never my own name.
function notifMatches(n, q) {
  if (!q) return true;
  // Notifications about my books carry the request (its requester); the
  // ones about books I asked for name the owner.
  const other = n.request && !n.own ? n.request.requesterName : n.book?.owner;
  return [n.title, other].filter(Boolean).join(" ").toLowerCase().includes(q);
}

function notifToolbarHtml(items, filter) {
  const unread = items.filter(notifIsNew).length;
  const label = escapeHtml(t("my_notif_search"));
  return `<div class="chat-toolbar notif-toolbar">
      <label class="chat-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="notif-search" type="search" autocomplete="off" value="${escapeHtml(appState.notifSearch || "")}" placeholder="${label}" aria-label="${label}" />
      </label>
      <div class="chat-filters" role="group" aria-label="${escapeHtml(t("my_notif_filters"))}">${Object.keys(NOTIF_FILTERS)
        .map((f) => `<button type="button" data-notif-filter="${f}" aria-pressed="${f === filter}" class="chat-filter${f === filter ? " is-active" : ""} cursor-pointer">${escapeHtml(t(`my_notif_filter_${f}`))}${f === "unread" && unread ? ` <span class="chat-filter-count">${unread}</span>` : ""}</button>`)
        .join("")}</div>
    </div>`;
}

function renderNotificationsPanel() {
  const items = myNotifications();
  // History is needed only for my books a notification is about (emailed the
  // requester, status checks) and for books that are asked for.
  const notifIds = new Set(items.map((n) => String(n.bookId)));
  ensureEvents(myBooks().filter((b) => b.status === "Requested" || notifIds.has(String(b.id))), renderMyPage);
  if (!items.length) return `<div class="my-empty"><p>${escapeHtml(t("my_notif_empty"))}</p></div>`;
  const filter = notifFilter();
  const q = (appState.notifSearch || "").trim().toLowerCase();
  const shown = items.filter(NOTIF_FILTERS[filter]).filter((n) => notifMatches(n, q));
  const emptyKey = q ? "my_notif_search_none" : `my_notif_empty_${filter}`;
  // Search and filters on top; the notifications, newest first, in their own
  // scroll area so the tabs stay in view.
  return `<div class="notif-box">${notifToolbarHtml(items, filter)}
    <p class="my-panel-note notif-note"><span>${escapeHtml(t("my_notif_email_note"))}</span><span>${escapeHtml(fillTemplate(t("my_notif_count"), { n: String(shown.length) }))}</span></p>
    ${shown.length ? `<ul class="my-notifs my-notifs-scroll" data-notif-list="${filter}" tabindex="0" aria-label="${escapeHtml(t("my_tab_notifications"))}">${shown
    .map((n) => {
      const isNew = notifIsNew(n);
      const title = notifTitle(n);
      const r = n.followUp ? null : n.request;
      // One quiet line under the title: handoff, station, then the time.
      const meta = [...(r ? [handoffLabel(r.handoff), r.station] : [])].filter(Boolean).map((x) => escapeHtml(x));
      const time = `<span title="${escapeHtml(exactTime(n.at))}">${escapeHtml(timeAgo(n.at))}</span>`;
      const actions = notificationActions(n);
      return `<li class="my-notif${isNew ? " is-new" : ""}">
          <span class="my-notif-icon" aria-hidden="true">${BELL_ICON}</span>
          <div class="my-notif-body">
            <div class="flex items-start gap-2">
              <p class="my-notif-title">${escapeHtml(title)}</p>
              ${isNew ? `<span class="my-new">${escapeHtml(t("my_notif_new"))}</span>` : ""}
            </div>
            ${n.note ? `<p class="my-notif-note">“${escapeHtml(n.note)}”</p>` : ""}
            <p class="my-notif-time">${[...meta, time].join(" · ")}</p>
          </div>
          ${actions ? `<div class="my-notif-actions">${actions}</div>` : ""}
        </li>`;
    })
    .join("")}</ul>` : `<div class="chat-list-empty"><p>${escapeHtml(t(emptyKey))}</p></div>`}</div>`;
}

/** Notifications → a filter chip, or typing in Search. */
export function onNotifFilter(filter) {
  if (!NOTIF_FILTERS[filter]) return;
  appState.notifFilter = filter;
  renderMyPage();
}
export function onNotifSearch(value) {
  appState.notifSearch = value;
  renderMyPage();
}

// Requests tab count: new requests for my books only, those that came in
// since I last opened the Requests tab (kept in this browser, per member).
// My own requests and waitlist places don't count; nor cancelled ones.
const REQ_SEEN_KEY = "bc_requests_seen";
function reqSeenMap() {
  try {
    return JSON.parse(localStorage.getItem(REQ_SEEN_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function getReqSeen() {
  return currentMember ? Number(reqSeenMap()[currentMember.id] || 0) : 0;
}
function setReqSeen(ms) {
  if (!currentMember) return;
  const map = reqSeenMap();
  map[currentMember.id] = ms;
  try {
    localStorage.setItem(REQ_SEEN_KEY, JSON.stringify(map));
  } catch {
    // Private mode or storage full: the count just stays until next time.
  }
}
export function newRequestCount() {
  const seen = getReqSeen();
  const mine = new Set(memberData.myRequests.map((r) => String(r.id)));
  return memberData.ownerRequests.filter(
    (r) => r.type !== "Waitlist" && !r.cancelledAt && !mine.has(String(r.id)) && heldForRequest(r) && reqTime(r) > seen
  ).length;
}

// The three numbers above the tabs: what the member has done, all time.
//   Requests: requests I sent + requests other members sent me (waitlist
//     places don't count; cancelled requests still do: they were made).
//   Swaps: books handed over to me + books I handed over to someone.
// A request counts as a swap when the book's history shows it was handed
// over after that request (and before the round ended).

// Requests other members made for books I listed or held at the time.
function receivedRequests() {
  const mine = new Set(memberData.myRequests.map((r) => String(r.id)));
  const byId = new Map();
  // Live requests on books I hold now; for a Pass Along book only those made
  // after it reached me (earlier ones went to an earlier holder).
  for (const r of memberData.ownerRequests) if (heldForRequest(r)) byId.set(String(r.id), r);
  // Requests made to me for a Pass Along book that has moved on since.
  for (const r of memberData.pastOwnerRequests) if (!byId.has(String(r.id))) byId.set(String(r.id), r);
  return [...byId.values()].filter((r) => r.type !== "Waitlist" && !mine.has(String(r.id)));
}

function sentRequests() {
  return memberData.myRequests.filter((r) => r.type !== "Waitlist");
}

const ROUND_STEP_TYPES = new Set(["requested", "handed_over", "returned", "passed_along", "available", "cancelled"]);
function handedOverAfter(r) {
  const book = bookById(r.bookId);
  if (!book) return false;
  // Not counted until the book's history is here (a guess from its latest
  // change would come and go once it loads).
  if (!historyLoaded(book.id)) return false;
  const at = reqTime(r);
  if (cachedEvents(book.id).some((e) => e.at > at && ROUND_STEP_TYPES.has(e.type))) return Boolean(roundSteps(book, at).handedAt);
  // Older books kept no history of the steps: only the latest change is known
  // (a Borrowed book whose only change since the request is the handover),
  // the same rule Notifications uses.
  const changedAt = book.lastEventAt ? toMillisOrNull(book.lastEventAt) : null;
  return Boolean(changedAt && changedAt > at && book.lastEvent === "borrowed" && book.status === "Borrowed");
}

function myStats() {
  const sent = sentRequests();
  const received = receivedRequests();
  // Histories of the books these requests are about (some are no longer mine).
  ensureEvents([...new Set([...sent, ...received].map((r) => String(r.bookId)))].map(bookById).filter(Boolean), renderMyPage);
  return {
    shared: myBooks().length,
    sent: sent.length,
    received: received.length,
    swapsIn: sent.filter(handedOverAfter).length,
    swapsOut: received.filter(handedOverAfter).length
  };
}

// Activity cards: the details ("1 sent · 2 received") stay out of sight. Hover
// the number on a computer, or tap it on a phone, to see them; a tap
// elsewhere or Escape closes them.
function closeStatDetails(except = null) {
  document.querySelectorAll(".my-stat.is-open").forEach((card) => {
    if (card === except) return;
    card.classList.remove("is-open");
    card.querySelector(".my-stat-value")?.setAttribute("aria-expanded", "false");
  });
}
document.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest(".my-stat-value") : null;
  const card = btn?.closest(".my-stat") || null;
  closeStatDetails(card);
  if (!card) return;
  const open = card.classList.toggle("is-open");
  btn.setAttribute("aria-expanded", String(open));
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeStatDetails();
});

// "1 sent · 2 received": each half in its own piece, so on a phone they sit on
// two lines (the "·" is hidden there) instead of breaking in the middle.
function splitStatLine(el, value) {
  el.replaceChildren();
  value.split(" · ").forEach((part, i) => {
    if (i) el.append(Object.assign(document.createElement("span"), { className: "my-stat-split-dot", textContent: " · " }));
    el.append(Object.assign(document.createElement("span"), { className: "my-stat-split-part", textContent: part }));
  });
}

function renderMyStats() {
  const s = myStats();
  const text = {
    "my-stat-shared": String(s.shared),
    "my-stat-requests": String(s.sent + s.received),
    "my-stat-requests-split": fillTemplate(t("my_stat_requests_split"), { sent: String(s.sent), received: String(s.received) }),
    "my-stat-swaps": String(s.swapsIn + s.swapsOut),
    "my-stat-swaps-split": fillTemplate(t("my_stat_swaps_split"), { given: String(s.swapsOut), received: String(s.swapsIn) })
  };
  for (const [id, value] of Object.entries(text)) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (!memberData.loaded) el.textContent = id.endsWith("-split") ? "" : "–";
    else if (id.endsWith("-split")) splitStatLine(el, value);
    else el.textContent = value;
  }
}

export function renderMyPage() {
  if (!isMyPageOpen()) return;
  document.getElementById("my-page-loading")?.classList.toggle("hidden", appState.memberChecked || Boolean(currentMember));
  document.getElementById("my-page-identity")?.classList.toggle("hidden", !currentMember);
  document.getElementById("my-page-content")?.classList.toggle("hidden", !currentMember);
  if (!currentMember) {
    document.getElementById("my-greeting").replaceChildren();
    document.getElementById("my-greeting")?.classList.add("hidden");
    document.getElementById("my-greeting-fallback")?.classList.remove("hidden");
    document.getElementById("my-id").textContent = "";
    document.getElementById("my-panel").replaceChildren();
    if (appState.memberChecked) syncMyPageRoute();
    return;
  }
  // The name sits in its own span (#my-name) inside the translated sentence.
  const greeting = document.getElementById("my-greeting");
  const name = escapeHtml(currentMember.name || currentMember.id);
  greeting.innerHTML = escapeHtml(t("my_welcome")).replace("{name}", `<span id="my-name">${name}</span>`);
  // "Welcome back, Varun" once the member is known; "My page" until then.
  document.getElementById("my-greeting")?.classList.remove("hidden");
  document.getElementById("my-greeting-fallback")?.classList.add("hidden");
  document.getElementById("my-id").textContent = currentMember.id;
  // Unread only: notifications that came after I last looked at the tab
  // (none while I'm looking at it). The "New" labels inside the tab use the
  // time the page was opened, so they stay while the page is open.
  const count = appState.myTab === "notifications" && memberData.loaded ? 0 : newNotificationCount();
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
  // New notifications: the bell on the Notifications tab lights up (saffron).
  document.querySelector('[data-my-tab="notifications"]')?.classList.toggle("has-new", count > 0);
  // How many books on each of the other tabs (once the lists have loaded).
  const unread = unreadChatCount();
  const msgBadge = document.getElementById("my-msg-count");
  if (msgBadge) {
    msgBadge.textContent = String(unread);
    msgBadge.classList.toggle("hidden", unread === 0);
  }
  // Unread messages: the chat icon on the Conversations tab lights up too.
  document.querySelector('[data-my-tab="messages"]')?.classList.toggle("has-new", unread > 0);
  renderMyStats();
  // My books: how many. Requests: new requests for my books only (none
  // while I'm looking at the tab).
  const tabCounts = {
    "my-books-count": myBooks().length,
    "my-req-count": appState.myTab === "requests" && memberData.loaded ? 0 : newRequestCount()
  };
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
  const hadFocus = document.activeElement?.id === "chat-text";
  // A live update while typing in Conversations → Search keeps the cursor there.
  const search = ["chat-search", "notif-search"].includes(document.activeElement?.id) ? document.activeElement : null;
  const searchPos = search?.selectionStart ?? null;
  panel.innerHTML =
    appState.myTab === "messages" ? renderMessagesPanel()
    : appState.myTab === "books" ? renderMyBooksPanel()
    : appState.myTab === "requests" ? renderMyRequestsPanel()
    : renderNotificationsPanel();
  focusedMyCard()?.classList.add("is-focus");
  if (appState.myTab === "messages") afterMessagesRender(hadFocus);
  if (search) {
    const box = document.getElementById(search.id);
    box?.focus();
    if (searchPos != null) box?.setSelectionRange?.(searchPos, searchPos);
  }
  if (appState.myTab === "requests") setReqSeen(Date.now());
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
export async function onMyPageAction(action, bookId, requestId) {
  if (action === "open-my-book") {
    showMyTab("books", bookId);
    return;
  }
  if (action === "return-it") {
    await tellOwnerReturned(bookId);
    return;
  }
  // Message Priya (a request for my book): that request's conversation.
  if (action === "owner-chat") {
    openConversation(bookId); // bookId holds the request id here
    return;
  }
  // Message owner / Conversation on a Requests card: that chat, in Conversations.
  if (action === "chat") {
    openConversation(requestId || myChatIdFor(bookId));
    return;
  }
  if (action === "my-req") {
    showMyTab("requests", bookId, requestId);
    return;
  }
  if (action === "req-cancel" || action === "req-cancel-no") {
    appState.confirmCancelId = action === "req-cancel" ? String(requestId) : "";
    renderMyPage();
    return;
  }
  if (action === "req-cancel-yes") {
    await cancelMyRequest(requestId);
    return;
  }
  const book = bookById(bookId);
  if (!book || !currentMember) return;
  if (action === "progress") {
    openProgressModal(bookId);
    return;
  }
  if (action === "request-now") {
    openRequestModal(bookId);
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
}

