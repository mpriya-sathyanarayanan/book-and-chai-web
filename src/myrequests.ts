// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// My page: the books I have requested, and cancelling a request.

import { arrayUnion, doc, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import { addBookEvent, cachedEvents, ensureEvents, eventCache, myRoundProgress, progressStepsHtml } from "./history";
import { t } from "./i18n";
import { callMailHelper } from "./mail";
import { currentMember, memberData } from "./member";
import { loginExpired, myActionBtn, myBookHead, myBorrowing, myPageSlice, renderMyPage, statusLabel } from "./mypage";
import { reqTime } from "./notifications";
import { reportFoldHtml } from "./reports";
import { reportMs } from "./reportThread";
import { applyStatusChange } from "./status";
import { bookById, otherAvailableCopy, renderBooks } from "./shelf";
import { appState } from "./state";
import { showToast } from "./ui";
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

// ---------- My requests ----------
// Books I asked for or am waiting for (my latest entry per book), with the
// book's progress and a button to cancel. Cancelling a request that is still
// waiting for the owner puts the book back to Available; leaving a waitlist
// or removing a request that has ended only changes my own entry.
const MY_REQ_STEPS = new Set(["requested", "handed_over", "returned", "passed_along", "available", "cancelled"]);
const REQ_LIVE_WINDOW_MS = 10 * 60 * 1000; // a request is saved up to this long after the book move

// Where my request stands: live (waiting for the owner), with_me (handed
// over to me), waiting (waitlist), ended (fell through, cancelled by the
// owner, or handed over and back), gone (no longer on the shelf).
function myRequestState(r, book) {
  if (!book) return "gone";
  if (r.type === "Waitlist") return "waiting";
  const at = reqTime(r);
  const changedAt = toMillisOrNull(book.lastEventAt);
  if (book.status === "Requested" && book.lastEvent === "requested") {
    // Still my request if the book's "requested" stamp is mine (the request is
    // saved together with it, or seconds after). A stamp still being saved counts.
    if (changedAt === null || (at >= changedAt && at < changedAt + REQ_LIVE_WINDOW_MS)) return "live";
    return "ended";
  }
  if (book.status === "Borrowed" && changedAt !== null && changedAt > at) {
    // With me if the only step since my request is the handover (no return,
    // and nobody else asked in between).
    const steps = cachedEvents(book.id).filter((e) => e.at > at && MY_REQ_STEPS.has(e.type));
    if (steps.length ? steps.every((e) => e.type === "handed_over") : book.lastEvent === "borrowed") {
      return "with_me";
    }
  }
  return "ended";
}

// Am I on this book's waitlist right now? Once per round: my latest entry for
// the book is a waitlist entry I haven't left, and the book hasn't been
// Available since I joined (a request that fell through, a return, a
// pass-along or a cancel makes it Available; then the round is over and I
// can join the next waitlist). While true, the shelf shows "On waitlist"
// instead of a Waitlist button, and the form refuses a second entry.
const BACK_ON_SHELF = new Set(["available", "returned", "passed_along", "cancelled"]);
export function onWaitlistFor(book) {
  if (!currentMember || !book || book.status === "Available") return false;
  const r = myBorrowing().find((x) => String(x.bookId) === String(book.id));
  if (!r || r.type !== "Waitlist") return false;
  const at = reqTime(r);
  if (cachedEvents(book.id).some((e) => e.at > at && BACK_ON_SHELF.has(e.type))) return false;
  // History not loaded yet: a book requested again after I joined must have
  // been Available in between.
  const changedAt = toMillisOrNull(book.lastEventAt);
  if (book.lastEvent === "requested" && changedAt !== null && changedAt > at) return false;
  return true;
}

// A Pass Along book handed over to me: become its holder, so it moves from
// Requests to My books (and its waitlist alerts come to me). The rules only
// let the member whose request it was handed to do this; older handovers
// (without the record) are refused, and the book is claimed when I pass it on.
const claimTried = new Set();
export async function claimHandedToMe() {
  if (!currentMember || !db) return;
  for (const r of myBorrowing()) {
    const book = bookById(r.bookId);
    const id = String(r.bookId);
    if (!book || book.tier !== "pass-along" || book.status !== "Borrowed" || r.type === "Waitlist") continue;
    if (memberData.bookIds.has(id) || claimTried.has(id) || myRequestState(r, book) !== "with_me") continue;
    claimTried.add(id);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", id), {
        ownerMemberId: currentMember.id,
        ownerEmail: currentMember.email,
        updatedAt: Date.now()
      });
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", id), { owner: currentMember.name || book.owner });
      await withTimeout(batch.commit());
    } catch (err) {
      console.warn("Pass Along book not claimed (older handover?):", err?.code || err);
    }
  }
}

// Do I have a status message about this book that's still open? Then
// Report status waits until it's closed (one open message per book).
export function myOpenReportFor(bookId) {
  for (const rep of memberData.reportThreads.values()) {
    if (String(rep.bookId) === String(bookId) && rep.state !== "resolved") return rep;
  }
  return null;
}

// My own live request for this book, as the shelf card shows it: "live"
// (waiting for the owner: ✓ Requested), "with_me" (handed over to me:
// ✓ With you), or "" (none: the card shows Request / Waitlist as usual).
// Same rule as My page → Requests.
export function myRequestOn(book) {
  if (!currentMember || !book) return "";
  const r = myBorrowing().find((x) => String(x.bookId) === String(book.id));
  if (!r || r.type === "Waitlist") return "";
  // Keep this book's history current (it only reloads when the book changed),
  // so a handover shows as "With you" without a page reload.
  ensureEvents([book], renderBooks);
  const state = myRequestState(r, book);
  return state === "live" || state === "with_me" ? state : "";
}

const MY_REQ_ORDER = { live: 0, with_me: 1, waiting: 2, ended: 3, gone: 4 };
export function myRequestsSorted() {
  if (!currentMember) return [];
  return myBorrowing()
    .filter((r) => !memberData.bookIds.has(String(r.bookId)))
    .map((r) => {
      const book = bookById(r.bookId);
      return { r, book, state: myRequestState(r, book) };
    })
    .sort((x, y) => MY_REQ_ORDER[x.state] - MY_REQ_ORDER[y.state] || reqTime(y.r) - reqTime(x.r));
}

function myRequestLine(x) {
  const { r, book, state } = x;
  const when = `<span title="${escapeHtml(exactTime(reqTime(r)))}">${escapeHtml(timeAgo(reqTime(r)))}</span>`;
  const owner = book?.owner || r.owner || t("member_fallback");
  const asked = fillTemplate(t(r.type === "Waitlist" ? "my_req_waitlisted" : "my_req_requested"), { owner: escapeHtml(owner) });
  // Once my request has ended: how MY round went, not what the book does now.
  const round = state === "ended" && book ? myRoundProgress(book, reqTime(r)) : null;
  const again = requestAgainKind(x);
  const stateText =
    round?.outcome === "returned" ? fillTemplate(t("my_req_state_returned"), { when: timeAgo(round.at) })
    : round?.outcome === "passed" ? fillTemplate(t("my_req_state_passed_to_you"), { when: timeAgo(round.at) })
    : again ? t(`my_req_state_ended_${again}`)
    : state === "waiting" && book?.status === "Available" ? t("my_req_state_waiting_available") : t(`my_req_state_${state}`);
  // The organizer fixed the book's status after I asked: say so first.
  const fixed = again ? organizerFixAfter(r) : "";
  const fixedLine = fixed
    ? `<p class="my-req-fixed text-xs text-ink mt-1">${escapeHtml(fillTemplate(t("my_req_fixed_by_admin"), { status: statusLabel(fixed) }))}</p>`
    : "";
  return `<p class="text-[11px] text-sepia mt-2">${asked} · ${when}</p>
    ${fixedLine}<p class="my-req-state is-${state} text-xs text-ink mt-1">${escapeHtml(fillTemplate(stateText, { owner }))}</p>`;
}

// My request fell through (the owner or the organizer put the book back, or
// someone else has it now): "available" (request it again) or "taken" (join
// the waitlist). "" for anything else, e.g. a round that went to the end.
function requestAgainKind(x) {
  const { r, book, state } = x;
  if (state !== "ended" || !book || r.type === "Waitlist") return "";
  if (myRoundProgress(book, reqTime(r)).outcome !== "ended") return "";
  if (onWaitlistFor(book)) return "";
  return book.status === "Available" ? "available" : "taken";
}

// The status the organizer set on this book after my request, if they did.
function organizerFixAfter(r) {
  let fixed = "";
  let fixedAt = 0;
  for (const rep of memberData.reportThreads.values()) {
    if (String(rep.bookId) !== String(r.bookId) || !rep.fixedStatus) continue;
    const at = reportMs(rep.resolvedAt) ?? 0;
    if (at >= reqTime(r) && at >= fixedAt) {
      fixed = rep.fixedStatus;
      fixedAt = at;
    }
  }
  return fixed;
}

function myCancelHtml(x) {
  const { r, state } = x;
  const id = String(r.bookId);
  if (state === "with_me") return `<p class="my-delete-row text-[11px] text-sepia">${escapeHtml(t("my_req_cant_cancel"))}</p>`;
  const kind = state === "live" ? "cancel" : state === "waiting" ? "leave" : "remove";
  if (appState.confirmCancelId === id) {
    const title = x.book?.title || r.bookTitle || "";
    return `<div class="my-delete-row my-delete-confirm" role="alert">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t(`my_req_${kind}_confirm`), { title, owner: x.book?.owner || r.owner || t("member_fallback") }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          <button type="button" data-my-action="req-cancel-yes" data-book-id="${escapeHtml(id)}" class="my-btn-danger cursor-pointer">${escapeHtml(t(`my_req_${kind}_yes`))}</button>
          <button type="button" data-my-action="req-cancel-no" data-book-id="${escapeHtml(id)}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("my_req_keep"))}</button>
        </div>
      </div>`;
  }
  return `<div class="my-delete-row"><button type="button" data-my-action="req-cancel" data-book-id="${escapeHtml(id)}" class="my-btn-delete cursor-pointer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>${escapeHtml(t(`my_req_${kind}_btn`))}</button></div>`;
}

export function renderMyRequestsPanel() {
  const all = myRequestsSorted();
  const { list, pager } = myPageSlice("reqs", all);
  ensureEvents(list.map((x) => x.book).filter(Boolean), renderMyPage);
  if (!all.length) {
    return `<div class="my-empty"><p>${escapeHtml(t("my_req_empty"))}</p>
      <button type="button" onclick="closeModal('my-page-modal'); document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' })" class="btn btn-primary btn-sm mt-3 cursor-pointer">${escapeHtml(t("my_req_browse"))}</button></div>`;
  }
  return (
    list
      .map((x) => {
        const { r, book, state } = x;
        const id = String(r.bookId);
        // On a waitlist (not yet available again): just "you're waiting",
        // without the book's status or progress (another member's round).
        const waitingOnly = state === "waiting" && book?.status !== "Available";
        const head = book
          ? myBookHead(book, false, !waitingOnly)
          : `<h4 class="book-title">${escapeHtml(r.bookTitle || "")}</h4>`;
        let actions = "";
        const again = requestAgainKind(x);
        if (state === "waiting" && book?.status === "Available") actions = myActionBtn("request-now", id, "my_btn_request_now", true);
        // Still waiting, but another member's copy is available now: a note.
        const other = waitingOnly ? otherAvailableCopy(book) : null;
        // Ended without the book reaching me: request it again, or join its waitlist.
        if (again) actions = myActionBtn("request-now", id, again === "available" ? "my_btn_request_again" : "my_btn_join_waitlist", true);
        if (state === "with_me" && book?.tier === "pass-along") actions = myActionBtn("pass-on", id, "my_btn_pass_on", true);
        // A Lend book with me: tell the owner I've returned it (only they can
        // mark it returned); while that message is open, show that it's sent.
        if (state === "with_me" && book?.tier !== "pass-along") {
          actions = myOpenReportFor(id)
            ? `<button type="button" disabled class="book-btn-secondary is-waiting">${escapeHtml(t("my_btn_return_reported"))}</button>`
            : myActionBtn("return-it", id, "my_btn_return_it", true);
        }
        return `
        <article class="my-card" data-my-req="${escapeHtml(id)}">
          ${head}
          ${myRequestLine(x)}
          ${other ? `<p class="text-xs text-forest mt-1.5 leading-relaxed">${escapeHtml(t("req_other_copy"))}</p>` : ""}
          ${book && !again && !waitingOnly ? `<div class="mt-3">${state === "ended" ? myRoundProgress(book, reqTime(r)).html : progressStepsHtml(book)}</div>` : ""}
          ${actions ? `<div class="book-actions mt-3">${actions}</div>` : ""}
          ${myReportsHtml(id)}
          ${myCancelHtml(x)}
        </article>`;
      })
      .join("") + pager
  );
}

// My status messages about this book, newest first, each as a short
// conversation. See src/reports.ts.
function myReportsHtml(bookId) {
  const mine = memberData.myReports
    .filter((m) => String(m.bookId) === String(bookId))
    .map((m) => memberData.reportThreads.get(String(m.id)))
    .filter(Boolean)
    .sort((a, b) => (b.messages?.[0]?.at || 0) - (a.messages?.[0]?.at || 0));
  if (!mine.length) return "";
  return reportFoldHtml(mine, "member", `req-${bookId}`);
}
// "I've returned it": a status message to the owner (they mark it returned);
// added to my open message about the book if there is one.
export async function tellOwnerReturned(bookId) {
  const book = bookById(bookId);
  if (!book || !currentMember) return;
  if (isOffline()) {
    showToast(t("my_err_title"), t("err_offline"));
    return;
  }
  const text = t("ret_msg");
  const open = myOpenReportFor(bookId);
  try {
    if (open) {
      await withTimeout(updateDoc(doc(db, "artifacts", appId, "public", "data", "reports", String(open.id)), {
        messages: arrayUnion({ from: "member", text, at: Date.now() }),
        updatedAt: serverTimestamp()
      }));
    } else {
      const mine = myBorrowing().find((r) => String(r.bookId) === String(bookId) && r.type !== "Waitlist");
      const result = await applyStatusChange({ book, action: "flag-checkin", member: currentMember, note: text, requestId: mine?.id || "", adminFollowUp: false });
      if (!result.ok) throw result.err || new Error(result.error);
    }
    showToast(t("my_status_updated"), fillTemplate(t("ret_sent"), { owner: book.owner || t("rep_owner") }));
  } catch (err) {
    showToast(t("my_err_title"), saveErrorText(err));
  }
}

// Cancel my live request (book back to Available, the owner is told), leave
// a waitlist, or take an ended request off my list.
export async function cancelMyRequest(bookId) {
  const x = myRequestsSorted().find((y) => String(y.r.bookId) === String(bookId));
  if (!x || !currentMember) return;
  if (isOffline()) {
    showToast(t("my_req_err_title"), t("err_offline"));
    return;
  }
  const { r, book, state } = x;
  const kind = state === "live" ? "cancel" : state === "waiting" ? "leave" : "remove";
  const reqRef = doc(db, "artifacts", appId, "public", "data", "requests", String(r.id));
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
  // The owner's view of the request (names only) is marked too, so it drops
  // off their list. Requests from before the private layout may not have
  // one until the organizer's admin page adds it: then cancel without it.
  const save = async (withOwnerView) => {
    const batch = writeBatch(db);
    batch.update(reqRef, { cancelledAt: serverTimestamp() });
    if (withOwnerView) batch.update(doc(db, "artifacts", appId, "public", "data", "owner_requests", String(r.id)), { cancelledAt: serverTimestamp() });
    if (state === "live" && book) {
      // All in one batch (the rules check it): the book is Available again,
      // its history gets a "cancelled" step, and request_cancels/{bookId}
      // names the request, which lets me (not only the owner) move the book.
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", String(book.id)), {
        status: "Available",
        lastEvent: "available",
        lastEventAt: serverTimestamp(),
        availableAt: serverTimestamp() // a new waitlist round starts
      });
      batch.set(doc(db, "artifacts", appId, "public", "data", "request_cancels", String(book.id)), {
        bookId: String(book.id),
        reqId: String(r.id),
        requesterName: r.requesterName || currentMember.name || "",
        cancelledAt: serverTimestamp()
      });
      addBookEvent(batch, book.id, "cancelled");
    }
    await withTimeout(batch.commit());
  };
  try {
    try {
      await save(true);
    } catch (err) {
      if (err?.code !== "not-found") throw err;
      await save(false);
    }
  } catch (err) {
    console.error("Cancel request error:", err?.code, err?.message, err);
    document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
    const denied = err?.code === "permission-denied";
    const expired = denied && (await loginExpired());
    showToast(t("my_req_err_title"), expired ? t("my_err_relogin") : denied ? t("my_req_err_denied") : saveErrorText(err));
    return;
  }
  appState.confirmCancelId = "";
  r.cancelledAt = Date.now();
  if (state === "live" && book) {
    book.status = "Available";
    book.lastEvent = "available";
    book.lastEventAt = Date.now();
    eventCache.delete(String(book.id));
    renderBooks();
  }
  renderMyPage();
  const title = book?.title || r.bookTitle || "";
  showToast(t(`my_req_${kind}_done_title`), fillTemplate(t(`my_req_${kind}_done_msg`), { title, owner: book?.owner || r.owner || "" }));
  if (state === "live" && book) emailOwnerCancelled(book);
}

// Tell the owner by email that the request was cancelled, and the waitlist
// that the book is available again (best effort; both are also on My page).
// The circle's mail helper sends them: only it can see their addresses.
async function emailOwnerCancelled(book) {
  await callMailHelper("cancelled", { bookId: String(book.id) });
}
