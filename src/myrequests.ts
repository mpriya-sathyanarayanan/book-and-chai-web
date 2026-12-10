// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// My page: the books I have requested, and cancelling a request.

import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import { addBookEvent, cachedEvents, ensureEvents, eventCache, myRoundProgress, progressStepsHtml } from "./history";
import { handoffLabel, t } from "./i18n";
import { currentMember, memberData } from "./member";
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

// A handoff belongs to a request, even when the same copy comes back later.
// Track claims per signed-in member so repeated snapshots don't start duplicate writes.
const claimAttempts = new WeakMap();
const retryableClaimErrors = new Set(["aborted", "deadline-exceeded", "internal", "resource-exhausted", "unavailable"]);

function canClaimHandoff(r, book) {
  return book?.tier === "pass-along" && book.status === "Borrowed" && r.type !== "Waitlist"
    && !memberData.bookIds.has(String(book.id)) && myRequestState(r, book) === "with_me";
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
  return state === "live" || state === "with_me" ? state : "";
}

const MY_REQ_ORDER = { live: 0, with_me: 1, waiting: 2, ended: 3, gone: 4, cancelled: 5, removed: 6 };
function myRequestsSorted() {
  if (!currentMember) return [];
  const latestIds = new Set(myBorrowing().map((r) => r.id));
  return memberData.myRequests
    .filter((r) => r.removedAt || !r.cancelledAt || r.type !== "Waitlist" || memberData.chats.has(String(r.id)))
    .map((r) => {
      const book = bookById(r.bookId);
      const latest = latestIds.has(r.id);
      const state = r.removedAt ? "removed" : r.cancelledAt ? "cancelled" : !book ? "gone" : latest ? myRequestState(r, book) : "ended";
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
    : round?.outcome === "returned" ? fillTemplate(t("my_req_state_returned"), { when: timeAgo(round.at) })
    : round?.outcome === "passed" ? fillTemplate(t("my_req_state_passed_to_you"), { when: timeAgo(round.at) })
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
  if (r.cancelledAt || r.removedAt) return "";
  const id = String(r.bookId);
  const requestId = escapeHtml(String(r.id));
  if (state === "with_me") return `<p class="my-delete-row text-[11px] text-sepia">${escapeHtml(t("my_req_cant_cancel"))}</p>`;
  const kind = state === "live" ? "cancel" : state === "waiting" ? "leave" : "remove";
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

function requestCardHtml({ r, book }, { requestDetails, showStatus, progress, notice = "", conversation = "", actions = "", management = "" }) {
  const requestId = String(r.id);
  const expanded = appState.expandedRequestIds.has(requestId) || appState.confirmCancelId === requestId;
  const handoff = [handoffLabel(r.handoff), r.station].filter(Boolean).join(" · ");
  const historyStatus = r.removedAt ? "my_req_state_removed"
    : r.cancelledAt ? (r.type === "Waitlist" ? "my_req_state_left_waitlist" : "my_req_state_cancelled")
    : "";
  return `
    <details class="my-card my-request-card" data-my-req="${escapeHtml(String(r.bookId))}" data-request-id="${escapeHtml(requestId)}"${expanded ? " open" : ""}>
      <summary class="my-request-summary">
        ${myBookHead({ title: r.bookTitle, tier: r.tier, ...book }, { showWaitlist: false, showStatus })}
        ${historyStatus ? `<span class="my-request-history-status text-xs font-semibold text-ink">${escapeHtml(t(historyStatus))}</span>` : ""}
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
          const active = book && book.status !== "Available" && String(latestRequestFor(id)?.id) === requestId;
          const requestedAt = r.type && reqTime(r);
          const progress = book && r.type === "Request" && requestedAt && !r.cancelledAt
            ? active ? progressStepsHtml(book) : myRoundProgress(book, requestedAt).html
            : "";
          const requestDetails = `<span class="block text-[11px] text-ink">${escapeHtml(fillTemplate(t("my_req_incoming"), { name }))}${requestedAt ? ` · <span title="${escapeHtml(exactTime(requestedAt))}">${escapeHtml(timeAgo(requestedAt))}</span>` : ""}</span>
            ${requestedAt || r.cancelledAt ? `<span class="my-req-state block text-xs text-ink mt-1">${escapeHtml(t(r.cancelledAt
              ? (r.type === "Waitlist" ? "my_req_state_left_waitlist" : "my_req_state_cancelled")
              : (r.type === "Waitlist" ? "chat_state_waitlist" : "step_requested")))}</span>` : ""}`;
          return requestCardHtml(x, {
            requestDetails, showStatus: Boolean(active), progress,
            conversation: chat || !r.cancelledAt ? conversationButtonHtml("owner", requestId, chat) : ""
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
        const historical = state === "ended" || state === "removed";
        const showProgress = book && !again && !waitingOnly && state !== "cancelled" && !(historical && r.type === "Waitlist");
        const chat = memberData.chats.get(requestId);
        return requestCardHtml(x, {
          requestDetails: myRequestLine(x),
          showStatus: Boolean(book && latest && !waitingOnly),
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

// Cancel my live request (book back to Available, the owner is told), leave
// a waitlist, or take an ended request off my list.
export async function cancelMyRequest(requestId) {
  const x = myRequestsSorted().find((y) => String(y.r.id) === String(requestId));
  if (!x || !currentMember) return;
  if (isOffline()) {
    showToast(t("my_req_err_title"), t("err_offline"));
    return;
  }
  const { r, book, state } = x;
  if (r.cancelledAt || r.removedAt || state === "with_me") return;
  const bookId = String(r.bookId);
  const kind = state === "live" ? "cancel" : state === "waiting" ? "leave" : "remove";
  const reqRef = doc(db, "artifacts", appId, "public", "data", "requests", String(r.id));
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
  // The owner's view of a cancellation is marked in the same batch.
  // Requests from before the private layout may not have
  // one until the organizer's admin page adds it: then cancel without it.
  const save = async (withOwnerView) => {
    const batch = writeBatch(db);
    batch.update(reqRef, kind === "remove" ? { removedAt: serverTimestamp() } : { cancelledAt: serverTimestamp() });
    if (kind !== "remove" && withOwnerView) batch.update(doc(db, "artifacts", appId, "public", "data", "owner_requests", String(r.id)), { cancelledAt: serverTimestamp() });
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
  if (kind === "remove") r.removedAt = Date.now();
  else r.cancelledAt = Date.now();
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
