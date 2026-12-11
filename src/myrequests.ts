// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// My page: the books I have requested, and cancelling a request.

import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import { addBookEvent, cachedEvents, ensureEvents, eventCache, historyLoaded, myRoundProgress, progressStepsHtml } from "./history";
import { callMailHelper } from "./mail";
import { handoffLabel, t } from "./i18n";
import { currentMember, heldForRequest, memberData } from "./member";
import { latestRequestFor, loginExpired, myActionBtn, myBookHead, myBorrowing, myPageSlice, renderMyPage } from "./mypage";
import { reqTime } from "./notifications";
import { canMessageOwner, conversationButtonHtml, myChatIdFor, returnSaid, sendChatMessage } from "./chat";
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
// Books I asked for or am waiting for, including earlier rounds, with the
// book's progress and a button to cancel. Cancelling a request that is still
// waiting for the owner puts the book back to Available. Ended requests stay
// in the history.
const MY_REQ_STEPS = new Set(["requested", "handed_over", "returned", "passed_along", "available", "cancelled"]);
const REQ_LIVE_WINDOW_MS = 10 * 60 * 1000; // a request is saved up to this long after the book move

// Where my request stands: live (waiting for the owner), with_me (handed
// over to me), waiting (waitlist), ended (fell through, cancelled by the
// owner, or handed over and back), gone (no longer on the shelf), or
// loading (the book was handed over after my request, but its history isn't
// here yet to say whether it was handed to me or to someone else).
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
    if (steps.length) return steps.every((e) => e.type === "handed_over") ? "with_me" : "ended";
    if (!historyLoaded(book.id)) return "loading";
    // Older books kept no history: only the latest change is known.
    if (book.lastEvent === "borrowed") return "with_me";
  }
  return "ended";
}

// Am I on this book's waitlist right now? Yes while my latest entry for the
// book is a waitlist entry I haven't left, and the book is taken. That's
// what My page and the "available again" emails go by: I stay on the
// waitlist (and keep being told) until I request the book or leave. While
// true, the shelf shows "On waitlist" instead of a Waitlist button, and the
// form refuses a second entry.
export function onWaitlistFor(book) {
  if (!currentMember || !book || book.status === "Available") return false;
  const r = myBorrowing().find((x) => String(x.bookId) === String(book.id));
  return Boolean(r && r.type === "Waitlist");
}

// A handoff belongs to a request, even when the same copy comes back later.
// Track claims per signed-in member so repeated snapshots don't start duplicate writes.
const claimAttempts = new WeakMap();
const retryableClaimErrors = new Set(["aborted", "deadline-exceeded", "internal", "resource-exhausted", "unavailable"]);

function canClaimHandoff(r, book) {
  // Only once the book's history confirms it was handed to me.
  return book?.tier === "pass-along" && book.status === "Borrowed" && r.type !== "Waitlist"
    && !memberData.bookIds.has(String(book.id)) && historyLoaded(book.id) && myRequestState(r, book) === "with_me";
}

async function claimHandoff(member, r, attempted) {
  const id = String(r.bookId);
  for (let attempt = 0; attempt < 2; attempt++) {
    const book = bookById(id);
    if (currentMember !== member || isOffline() || !canClaimHandoff(r, book)
        || !myBorrowing().some((latest) => latest.id === r.id)) {
      attempted.delete(r.id);
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", id), {
        ownerMemberId: member.id,
        ownerEmail: member.email,
        holderSince: serverTimestamp(),
        updatedAt: Date.now()
      });
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", id), { owner: member.name || book.owner });
      await batch.commit();
      return;
    } catch (err) {
      // The rules reject handoffs without a recorded recipient. Repeated reads
      // of that legacy record should not keep attempting to claim it.
      if (!retryableClaimErrors.has(err?.code)) {
        console.warn("Pass Along book not claimed:", err?.code || err);
        return;
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  // Let a later snapshot or reconnect retry after the bounded attempts.
  attempted.delete(r.id);
}

export async function claimHandedToMe() {
  const member = currentMember;
  if (!member || !db || isOffline()) return;
  let attempted = claimAttempts.get(member);
  if (!attempted) {
    attempted = new Set();
    claimAttempts.set(member, attempted);
  }
  const pending = [];
  for (const r of myBorrowing()) {
    if (attempted.has(r.id) || !canClaimHandoff(r, bookById(r.bookId))) continue;
    attempted.add(r.id);
    pending.push(claimHandoff(member, r, attempted));
  }
  await Promise.all(pending);
}

window.addEventListener("online", () => claimHandedToMe());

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
  // Still loading: keep the card's "✓ With you" (it can't be requested again
  // meanwhile); My page waits for the history before offering anything.
  if (state === "loading") return "with_me";
  return state === "live" || state === "with_me" ? state : "";
}

/** The book was handed over to me on my latest request (confirmed by its history). */
export function handedToMe(book) {
  if (!currentMember || !book) return false;
  const r = myBorrowing().find((x) => String(x.bookId) === String(book.id));
  return Boolean(r && r.type !== "Waitlist" && myRequestState(r, book) === "with_me");
}

const MY_REQ_ORDER = { live: 0, with_me: 1, loading: 1, waiting: 2, ended: 3, gone: 4, cancelled: 5 };
function myRequestsSorted() {
  if (!currentMember) return [];
  const latestIds = new Set(myBorrowing().map((r) => r.id));
  return memberData.myRequests
    .filter((r) => !r.cancelledAt || r.type !== "Waitlist" || memberData.chats.has(String(r.id)))
    .map((r) => {
      const book = bookById(r.bookId);
      const latest = latestIds.has(r.id);
      const state = r.cancelledAt ? "cancelled" : !book ? "gone" : latest ? myRequestState(r, book) : "ended";
      return { r, book, state, latest };
    })
    .sort((x, y) => MY_REQ_ORDER[x.state] - MY_REQ_ORDER[y.state] || reqTime(y.r) - reqTime(x.r));
}

export function myRequestCardsSorted() {
  const own = myRequestsSorted();
  if (!currentMember) return own;
  const ownIds = new Set(memberData.myRequests.map((r) => String(r.id)));
  const incoming = new Map();
  for (const r of memberData.ownerRequests) {
    if (!ownIds.has(String(r.id))) incoming.set(String(r.id), r);
  }
  // Requests made to me for a Pass Along book that has moved on since.
  for (const r of memberData.pastOwnerRequests) {
    if (!ownIds.has(String(r.id)) && !incoming.has(String(r.id))) incoming.set(String(r.id), r);
  }
  for (const chat of memberData.chats.values()) {
    const id = String(chat.id);
    if (!ownIds.has(id) && !incoming.has(id)) incoming.set(id, chat);
  }
  return own.concat([...incoming.values()]
    .sort((a, b) => reqTime(b) - reqTime(a))
    .map((r) => ({ r, book: bookById(r.bookId), incoming: true })));
}

function myRequestLine(x) {
  const { r, book, state } = x;
  const when = `<span title="${escapeHtml(exactTime(reqTime(r)))}">${escapeHtml(timeAgo(reqTime(r)))}</span>`;
  const owner = r.owner || book?.owner || t("member_fallback");
  const asked = fillTemplate(t(r.type === "Waitlist" ? "my_req_waitlisted" : "my_req_requested"), { owner: escapeHtml(owner) });
  // Once my request has ended: how MY round went, not what the book does now.
  const round = state === "ended" && book && r.type !== "Waitlist" ? myRoundProgress(book, reqTime(r)) : null;
  const again = requestAgainKind(x);
  const stateText =
    state === "cancelled" && r.type === "Waitlist" ? t("my_req_state_left_waitlist")
    : round?.outcome === "returned" ? t("my_req_state_returned")
    : round?.outcome === "passed" ? t("my_req_state_passed_to_you")
    : round?.outcome === "loading" ? t("my_req_state_loading")
    : round?.endedBy === "cancelled" ? t("my_req_state_cancelled")
    : again ? t(`my_req_state_ended_${again}`)
    : state === "waiting" && book?.status === "Available" ? t("my_req_state_waiting_available") : t(`my_req_state_${state}`);
  return `<span class="block text-[11px] text-sepia mt-1">${asked} · ${when}</span>
    <span class="my-req-state is-${state} block text-xs text-ink mt-1">${escapeHtml(fillTemplate(stateText, { owner }))}</span>`;
}

// My request fell through (the owner or the organizer put the book back, or
// someone else has it now): "available" (request it again) or "taken" (join
// the waitlist). "" for anything else, e.g. a round that went to the end.
function requestAgainKind(x) {
  const { r, book, state } = x;
  if (state !== "ended" || !x.latest || !book || r.type === "Waitlist" || memberData.bookIds.has(String(book.id))) return "";
  if (myRoundProgress(book, reqTime(r)).outcome !== "ended") return "";
  if (onWaitlistFor(book)) return "";
  return book.status === "Available" ? "available" : "taken";
}

function myCancelHtml(x) {
  const { r, state } = x;
  if (r.cancelledAt) return "";
  const id = String(r.bookId);
  const requestId = escapeHtml(String(r.id));
  if (state === "with_me") return `<p class="my-delete-row text-[11px] text-sepia">${escapeHtml(t("my_req_cant_cancel"))}</p>`;
  if (state !== "live" && state !== "waiting") return "";
  const kind = state === "live" ? "cancel" : "leave";
  if (appState.confirmCancelId === String(r.id)) {
    const title = x.book?.title || r.bookTitle || "";
    return `<div class="my-delete-row my-delete-confirm" role="alert">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t(`my_req_${kind}_confirm`), { title, owner: x.book?.owner || r.owner || t("member_fallback") }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          <button type="button" data-my-action="req-cancel-yes" data-book-id="${escapeHtml(id)}" data-request-id="${requestId}" class="my-btn-danger cursor-pointer">${escapeHtml(t(`my_req_${kind}_yes`))}</button>
          <button type="button" data-my-action="req-cancel-no" data-book-id="${escapeHtml(id)}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("my_req_keep"))}</button>
        </div>
      </div>`;
  }
  return `<div class="my-delete-row"><button type="button" data-my-action="req-cancel" data-book-id="${escapeHtml(id)}" data-request-id="${requestId}" class="my-btn-delete cursor-pointer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>${escapeHtml(t(`my_req_${kind}_btn`))}</button></div>`;
}

function requestCardHtml({ r, book }, { requestDetails, showStatus, progress, ended = false, notice = "", conversation = "", actions = "", management = "" }) {
  const requestId = String(r.id);
  const expanded = appState.expandedRequestIds.has(requestId) || appState.confirmCancelId === requestId;
  const handoff = [handoffLabel(r.handoff), r.station].filter(Boolean).join(" · ");
  // ended: "done" (the round went to the end: returned, or passed along to
  // the reader), "progress" (still going: waiting for the owner, or the book
  // is with the reader), false (no tag) or any other true value (it ended
  // without the book changing hands).
  const historyStatus = r.cancelledAt ? (r.type === "Waitlist" ? "my_req_state_left_waitlist" : "my_req_state_cancelled")
    : ended === "done" ? "my_req_done_tag" : ended === "progress" ? "my_req_progress_tag" : ended ? "my_req_ended_tag" : "";
  return `
    <details class="my-card my-request-card" data-my-req="${escapeHtml(String(r.bookId))}" data-request-id="${escapeHtml(requestId)}"${expanded ? " open" : ""}>
      <summary class="my-request-summary">
        ${myBookHead({ title: r.bookTitle, tier: r.tier, ...book }, { showWaitlist: false, showStatus })}
        ${historyStatus ? `<span class="my-request-history-status${r.cancelledAt ? " is-cancelled" : ""}${ended === "done" ? " is-done" : ended === "progress" ? " is-progress" : ""}">${escapeHtml(t(historyStatus))}</span>` : ""}
      </summary>
      ${notice ? `<p class="text-xs text-forest mt-1.5 leading-relaxed">${escapeHtml(notice)}</p>` : ""}
      ${progress ? `<div class="mt-3">${progress}</div>` : ""}
      <div class="my-req-info flex-wrap mt-3">
        <div class="min-w-0">
          ${requestDetails}
          ${handoff ? `<p class="text-[11px] text-sepia mt-0.5">${escapeHtml(handoff)}</p>` : ""}
        </div>
        ${conversation}
      </div>
      ${actions ? `<div class="book-actions mt-3">${actions}</div>` : ""}
      ${management}
    </details>`;
}

export function renderMyRequestsPanel() {
  const all = myRequestCardsSorted();
  const { list, pager } = myPageSlice("reqs", all);
  ensureEvents(list.map((x) => x.book).filter(Boolean), renderMyPage);
  if (!all.length) {
    return `<div class="my-empty"><p>${escapeHtml(t("my_req_empty"))}</p></div>`;
  }
  return (
    list
      .map((x) => {
        const { r, book, state, latest } = x;
        const id = String(r.bookId);
        const requestId = String(r.id);
        if (x.incoming) {
          const name = r.requesterName || r.memberName || t("member_fallback");
          const chat = memberData.chats.get(requestId);
          // Live only while I still hold the book and it was asked of me.
          const mine = heldForRequest(r);
          const active = mine && book && book.status !== "Available" && String(latestRequestFor(id)?.id) === requestId;
          const requestedAt = r.type && reqTime(r);
          const round = book && r.type === "Request" && requestedAt && !active ? myRoundProgress(book, requestedAt) : null;
          const progress = book && r.type === "Request" && requestedAt
            ? active ? progressStepsHtml(book) : round.html
            : "";
          const handedNow = active && book.status === "Borrowed";
          const passedOn = handedNow && book.tier === "pass-along";
          // Where this request stands now, not only that it was made.
          const stateKey = r.cancelledAt ? (r.type === "Waitlist" ? "my_req_state_left_waitlist" : "my_req_state_cancelled")
            : r.type === "Waitlist" ? "chat_state_waitlist"
            : !book ? "my_req_state_removed"
            : active ? (handedNow ? (passedOn ? "step_passed_along" : "step_handed_over") : "step_requested")
            : round?.outcome === "returned" ? "step_returned"
            : round?.outcome === "passed" ? "step_passed_along"
            : round?.outcome === "loading" ? "my_req_state_loading"
            : round?.endedBy === "cancelled" ? "my_req_state_cancelled"
            : "my_req_state_fell_through";
          const requestDetails = `<span class="block text-[11px] text-ink">${escapeHtml(fillTemplate(t("my_req_incoming"), { name }))}${requestedAt ? ` · <span title="${escapeHtml(exactTime(requestedAt))}">${escapeHtml(timeAgo(requestedAt))}</span>` : ""}</span>
            ${requestedAt || r.cancelledAt ? `<span class="my-req-state block text-xs text-ink mt-1">${escapeHtml(t(stateKey))}</span>` : ""}`;
          const finished = passedOn || round?.outcome === "returned" || round?.outcome === "passed";
          // No Completed / Ended tag until the history says which.
          const unknown = !passedOn && round?.outcome === "loading";
          return requestCardHtml(x, {
            requestDetails, showStatus: Boolean(active), progress,
            ended: r.type !== "Request" ? false
              : (!active || passedOn) ? (unknown ? false : finished ? "done" : true)
              : "progress",
            // A conversation can only start while the request is mine.
            conversation: chat || (mine && !r.cancelledAt) ? conversationButtonHtml("owner", requestId, chat) : ""
          });
        }
        // On a waitlist (not yet available again): just "you're waiting",
        // without the book's status or progress (another member's round).
        const waitingOnly = state === "waiting" && book?.status !== "Available";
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
          actions = returnSaid(book)
            ? `<button type="button" disabled class="book-btn-secondary is-waiting">${escapeHtml(t("my_btn_return_reported"))}</button>`
            : myActionBtn("return-it", id, "my_btn_return_it", true);
        }
        const historical = state === "ended" || state === "cancelled";
        const showProgress = book && !waitingOnly && !(historical && r.type === "Waitlist");
        const chat = memberData.chats.get(requestId);
        const round = state === "ended" && book && r.type !== "Waitlist" ? myRoundProgress(book, reqTime(r)) : null;
        return requestCardHtml(x, {
          requestDetails: myRequestLine(x),
          showStatus: Boolean(book && latest && !waitingOnly),
          // No Completed / Ended tag while the history that tells which is loading.
          ended: (state === "with_me" && book?.tier === "pass-along") || round?.outcome === "returned" || round?.outcome === "passed"
            ? "done"
            : round?.outcome === "loading" ? false
            // Still going: waiting for the owner, or a Lend book with me.
            : r.type !== "Waitlist" && (state === "live" || state === "with_me") ? "progress"
            : state === "ended" || state === "gone",
          notice: other ? t("req_other_copy") : "",
          progress: showProgress ? (historical ? myRoundProgress(book, reqTime(r)).html : progressStepsHtml(book)) : "",
          conversation: chat || (latest && book && canMessageOwner(book)) ? conversationButtonHtml("request", id, chat, requestId) : "",
          actions,
          management: myCancelHtml(x)
        });
      })
      .join("") + pager
  );
}

// "I've returned it": a message in my chat with the owner (they mark it
// returned on My page).
export async function tellOwnerReturned(bookId) {
  const book = bookById(bookId);
  if (!book || !currentMember) return;
  if (await sendChatMessage(myChatIdFor(bookId), t("ret_msg"), "returned")) {
    showToast(t("my_status_updated"), fillTemplate(t("ret_sent"), { owner: book.owner || t("rep_owner") }));
  }
}

// Cancel my live request (book back to Available, the owner is told), or
// leave a waitlist.
export async function cancelMyRequest(requestId) {
  const x = myRequestsSorted().find((y) => String(y.r.id) === String(requestId));
  if (!x || !currentMember) return;
  if (isOffline()) {
    showToast(t("my_req_err_title"), t("err_offline"));
    return;
  }
  const { r, book, state } = x;
  if (r.cancelledAt || (state !== "live" && state !== "waiting")) return;
  const bookId = String(r.bookId);
  const kind = state === "live" ? "cancel" : "leave";
  const reqRef = doc(db, "artifacts", appId, "public", "data", "requests", String(r.id));
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
  // The owner's view of a cancellation is marked in the same batch.
  // Requests from before the private layout may not have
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
  // The book is back on the shelf: the mail helper emails its waitlist
  // ("available again"), as it does when the owner puts a book back.
  if (state === "live" && book) callMailHelper("cancelled", { bookId: String(book.id) });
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
}
