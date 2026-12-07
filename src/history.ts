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

// Load history for these books (again when the book changed), then call onLoaded.
export function ensureEvents(bookList, onLoaded) {
  if (!db) return;
  for (const book of bookList) {
    const id = String(book.id);
    const stamp = eventStamp(book);
    const cached = eventCache.get(id);
    if (cached && (cached.stamp === stamp || cached.loading)) continue;
    eventCache.set(id, { stamp, events: cached?.events || [], loading: true });
    getDocs(collection(db, "artifacts", appId, "public", "data", "books", id, "events"))
      .then((snap) => {
        const events = [];
        snap.forEach((d) => {
          const e = d.data();
          events.push({ type: e.type, at: toMillis(e.at) });
        });
        eventCache.set(id, { stamp, events, loading: false });
        onLoaded?.();
      })
      .catch((err) => {
        console.error("Book history load error:", err?.code, err?.message, err);
        eventCache.set(id, { stamp, events: cached?.events || [], loading: false });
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
  const { steps, lastRound } = progressFor(book);
  const items = steps
    .map((s) => {
      const cls = s.current ? "is-current" : s.done ? "is-done" : "";
      const when = s.at ? `<span class="step-time" title="${escapeHtml(exactTime(s.at))}">${escapeHtml(timeAgo(s.at))}</span>` : "";
      const contacted = s.contactedAt
        ? `<span class="step-time step-contacted" title="${escapeHtml(exactTime(s.contactedAt))}">✉ ${escapeHtml(t("step_contacted"))}</span>`
        : "";
      return `<li class="${cls}"><span class="step-dot" aria-hidden="true"></span><span class="step-label">${escapeHtml(t(`step_${s.key}`))}</span>${when}${contacted}</li>`;
    })
    .join("");
  // After a return / pass-along the book is listed again; say when that was.
  const note = lastRound
    ? `<p class="text-[11px] text-sepia mt-2">${escapeHtml(fillTemplate(t(lastRound.key === "passed_along" ? "progress_relisted_pass" : "progress_relisted_lend"), { when: lastRound.at ? timeAgo(lastRound.at) : "" }))}</p>`
    : "";
  return `<ol class="progress-steps" aria-label="${escapeHtml(t("progress_title"))}">${items}</ol>${note}`;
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
