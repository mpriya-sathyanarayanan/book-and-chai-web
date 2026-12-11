// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Book history (books/{id}/events) and the progress modal.

import { bookProgress } from "./progress";
import { collection, doc, getDocs, serverTimestamp } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import { t } from "./i18n";
import { appState } from "./state";
import { openModal } from "./ui";
import { escapeHtml, exactTime, fillTemplate, timeAgo, toMillis } from "./util";

// ---------- Book history (books/{id}/events) ----------
// Public steps with no personal details, written in the same batch as the
// book change they record (the rules check this). Read for the timeline.
export const eventCache = new Map(); // bookId -> { stamp, events, loading }

function newEventId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function addBookEvent(batch, bookId, type, eventId = newEventId()) {
  batch.set(doc(db, "artifacts", appId, "public", "data", "books", String(bookId), "events", eventId), {
    type,
    at: serverTimestamp()
  });
}

// Changes when the book changes, so its history is loaded again. A server
// time that is still being written has no value yet: it counts as "pending".
export function eventStamp(book) {
  const v = book?.lastEventAt;
  const ms = typeof v === "number" ? v : v && (typeof v.toMillis === "function" || typeof v.seconds === "number") ? toMillis(v) : "pending";
  return `${book?.lastEvent || ""}:${ms}`;
}

export function cachedEvents(bookId) {
  return eventCache.get(String(bookId))?.events || [];
}

/**
 * The book's history has been read at least once (it may be empty for older
 * books). A read that failed doesn't count: an empty list then means "not
 * known yet", not "nothing happened".
 */
export function historyLoaded(bookId) {
  const cached = eventCache.get(String(bookId));
  return Boolean(cached && (cached.events.length || (!cached.loading && !cached.failed)));
}

// A history watched live (My page: my books and the books I'm asking for)
// is always current, so it isn't fetched again while its listener runs.
const liveIds = new Set();
export function setLiveEvents(bookId, events) {
  liveIds.add(String(bookId));
  eventCache.set(String(bookId), { stamp: "live", events, loading: false });
}
/**
 * The listener stopped: keep what it had on show (keep), or forget it. What it
 * had may miss the last steps (the update that stopped it can arrive before
 * them), so the history is read again the next time it's needed.
 */
export function endLiveEvents(bookId, keep) {
  const id = String(bookId);
  liveIds.delete(id);
  const cached = eventCache.get(id);
  if (cached && keep) eventCache.set(id, { stamp: "stale", events: cached.events, loading: false });
  else eventCache.delete(id);
}

// A history read that failed is tried again on the next render; these
// timers make sure there is one (a few times, further apart each time).
const failedReads = new Map(); // bookId -> failures in a row
const MAX_HISTORY_RETRIES = 3;

// Load history for these books (again when the book changed), then call onLoaded.
export function ensureEvents(bookList, onLoaded) {
  if (!db) return;
  for (const book of bookList) {
    const id = String(book.id);
    const stamp = eventStamp(book);
    const cached = eventCache.get(id);
    if (liveIds.has(id) || (cached && (cached.stamp === stamp || cached.loading))) continue;
    eventCache.set(id, { stamp, events: cached?.events || [], loading: true });
    getDocs(collection(db, "artifacts", appId, "public", "data", "books", id, "events"))
      .then((snap) => {
        const events = [];
        snap.forEach((d) => {
          const e = d.data();
          events.push({ type: e.type, at: toMillis(e.at) });
        });
        failedReads.delete(id);
        if (liveIds.has(id)) return; // a live listener took over meanwhile
        eventCache.set(id, { stamp, events, loading: false });
        onLoaded?.();
      })
      .catch((err) => {
        console.error("Book history load error:", err?.code, err?.message, err);
        if (liveIds.has(id)) return;
        // Not current for any version of the book: read again next time.
        eventCache.set(id, { stamp: "failed", events: cached?.events || [], loading: false, failed: true });
        const failures = (failedReads.get(id) || 0) + 1;
        failedReads.set(id, failures);
        if (failures <= MAX_HISTORY_RETRIES) setTimeout(() => onLoaded?.(), 2000 * failures);
      });
  }
}

function progressFor(book) {
  return bookProgress(
    {
      tier: book.tier,
      status: book.status,
      createdAt: book.createdAt ? toMillis(book.createdAt) : null,
      lastEvent: book.lastEvent,
      lastEventAt: book.lastEventAt ? toMillis(book.lastEventAt) : null
    },
    cachedEvents(book.id)
  );
}

// The four-step timeline: listed, requested, handed over, returned / passed along.
export function progressStepsHtml(book) {
  const { steps } = progressFor(book);
  const items = steps
    .map((s) => {
      const cls = s.current ? "is-current" : s.done ? "is-done" : "";
      const when = s.at ? `<span class="step-time" title="${escapeHtml(exactTime(s.at))}">${escapeHtml(timeAgo(s.at))}</span>` : "";
      const contacted = s.contactedAt
        ? `<span class="step-time step-contacted" title="${escapeHtml(exactTime(s.contactedAt))}">✓ ${escapeHtml(t("step_contacted"))}</span>`
        : "";
      return `<li class="${cls}"><span class="step-dot" aria-hidden="true"></span><span class="step-label">${escapeHtml(t(`step_${s.key}`))}</span>${when}${contacted}</li>`;
    })
    .join("");
  // (After a return / pass-along the book shows "Listed · just now" again: no extra note.)
  return `<ol class="progress-steps" aria-label="${escapeHtml(t("progress_title"))}">${items}</ol>`;
}

// The progress of MY round with a book (My page → Requests, once my request
// has ended): from my request to its handover and return / pass-along, not
// what the book does after that. outcome: "returned" (Lend, I gave it
// back), "passed" (Pass Along, it was passed to me), "ended" (it fell
// through, was cancelled, or someone else got it), or "loading" (the book's
// history isn't here yet).
/**
 * One member's round with a book, from the book's history: when they asked
 * (lined up with the book's own "requested" step), when it was handed over
 * (Pass Along: passed to them) and when it came back, or when the request
 * ended without a handover (someone else got it, cancelled, fell through).
 */
export function roundSteps(book, reqAt) {
  const events = [...cachedEvents(book.id)].sort((a, b) => a.at - b.at);
  const mine = events
    .filter((e) => e.type === "requested" && Math.abs(e.at - reqAt) < 10 * 60 * 1000)
    .sort((a, b) => Math.abs(a.at - reqAt) - Math.abs(b.at - reqAt))[0];
  if (mine) reqAt = mine.at;
  let handed = null;
  let finished = null;
  let ended = null;
  for (const e of events) {
    if (e.at <= reqAt) continue;
    if (!handed && (e.type === "available" || e.type === "cancelled" || e.type === "requested")) {
      ended = e.at;
      break;
    }
    if (!handed && e.type === "handed_over") handed = e.at;
    else if (handed && (e.type === "returned" || e.type === "passed_along")) {
      finished = e.at;
      break;
    }
  }
  return { requestedAt: reqAt, handedAt: handed, finishedAt: finished, endedAt: ended, passAlong: book.tier === "pass-along" };
}

export function myRoundProgress(book, reqAt) {
  const events = [...cachedEvents(book.id)].sort((a, b) => a.at - b.at);
  // Older requests carry the device's time, not the server's: line it up with
  // the book's own "requested" step (saved in the same batch) when close.
  const mine = events
    .filter((e) => e.type === "requested" && Math.abs(e.at - reqAt) < 10 * 60 * 1000)
    .sort((a, b) => Math.abs(a.at - reqAt) - Math.abs(b.at - reqAt))[0];
  if (mine) reqAt = mine.at;
  const passAlong = book.tier === "pass-along";
  const starts = events.filter((e) => e.at <= reqAt && ["listed", "returned", "passed_along"].includes(e.type));
  const listedAt = starts.length ? starts[starts.length - 1].at : book.createdAt ? toMillis(book.createdAt) : null;
  let endedBy = null;
  let handed = null;
  let finished = null;
  for (const e of events) {
    if (e.at <= reqAt) continue;
    if (!handed && (e.type === "available" || e.type === "cancelled" || e.type === "requested")) {
      endedBy = e.type; // fell through / cancelled / someone else
      break;
    }
    if (!handed && e.type === "handed_over") handed = e.at;
    else if (handed && (e.type === "returned" || e.type === "passed_along")) {
      finished = e.at;
      break;
    }
  }
  const raw = passAlong
    ? [["listed", listedAt], ["requested", reqAt], ["passed_along", handed]]
    : [["listed", listedAt], ["requested", reqAt], ["handed_over", handed], ["returned", finished]];
  const lastDone = raw.reduce((n, [, at], i) => (at ? i : n), 0);
  const items = raw
    .map(([key, at], i) => {
      const cls = i === lastDone ? "is-current" : at && i < lastDone ? "is-done" : "";
      const when = at ? `<span class="step-time" title="${escapeHtml(exactTime(at))}">${escapeHtml(timeAgo(at))}</span>` : "";
      return `<li class="${cls}"><span class="step-dot" aria-hidden="true"></span><span class="step-label">${escapeHtml(t(`step_${key}`))}</span>${when}</li>`;
    })
    .join("");
  // Without the history, a round can't be told from one that fell through.
  const outcome = !historyLoaded(book.id) ? "loading" : passAlong ? (handed ? "passed" : "ended") : finished ? "returned" : "ended";
  return {
    outcome,
    endedBy,
    at: passAlong ? handed : finished,
    html: `<ol class="progress-steps" aria-label="${escapeHtml(t("progress_title"))}">${items}</ol>`
  };
}

function historyHtml(book) {
  const events = [...cachedEvents(book.id)].sort((a, b) => b.at - a.at);
  if (!events.length) return `<p class="text-[11px] text-sepia">${escapeHtml(t("progress_no_history"))}</p>`;
  return `<ul class="progress-history">${events
    .map((e) => `<li><span>${escapeHtml(t(`ev_${e.type}`))}</span><span class="text-sepia" title="${escapeHtml(exactTime(e.at))}">${escapeHtml(timeAgo(e.at))}</span></li>`)
    .join("")}</ul>`;
}

// Public "Progress" view from a book card.
let progressBookId = "";
export function openProgressModal(bookId) {
  const book = appState.books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  progressBookId = String(book.id);
  renderProgressModal();
  openModal("progress-modal");
  ensureEvents([book], renderProgressModal);
}

export function renderProgressModal() {
  const body = document.getElementById("progress-body");
  const book = appState.books.find((b) => String(b.id) === progressBookId);
  if (!body || !book) return;
  document.getElementById("progress-modal-title").textContent = book.title;
  document.getElementById("progress-modal-meta").textContent = `${book.city || ""} · ${t("card_shared_by")} ${book.owner || ""}`;
  body.innerHTML = `
    ${progressStepsHtml(book)}
    <h4 class="text-xs font-semibold text-ink mt-5 mb-2">${escapeHtml(t("progress_history"))}</h4>
    ${historyHtml(book)}`;
}
