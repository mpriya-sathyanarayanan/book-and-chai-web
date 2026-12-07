// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Small helpers with no page logic: time formatting, escaping, timeouts.

import { I18N, currentLang, t } from "./i18n";
import { showToast } from "./ui";

// Offline, the database client queues writes and waits instead of failing, so
// a form could look stuck. Check the connection first, and give up on a save
// that takes too long. (Queued writes live only in this page, so asking the
// person to reload also discards any half-finished save.)
const SAVE_TIMEOUT_MS = 15000;

export function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function withTimeout(promise, ms = SAVE_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error("Timed out waiting for the database");
      err.code = "timeout";
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Firestore Timestamp, millisecond number, or a just-written placeholder -> ms.
export function toMillis(v) {
  if (typeof v === "number") return v;
  if (v && typeof v.toMillis === "function") return v.toMillis();
  if (v && typeof v.seconds === "number") return v.seconds * 1000;
  return Date.now(); // pending server timestamp: it's happening now
}

// "2 hours ago" / "2 時間前" in the current language.
export function timeAgo(ms) {
  const diffSec = Math.round((ms - Date.now()) / 1000);
  if (Math.abs(diffSec) < 60) return t("act_just_now");
  const rtf = new Intl.RelativeTimeFormat(currentLang === "ja" ? "ja" : "en", { numeric: "auto" });
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, sec] of units) {
    if (Math.abs(diffSec) >= sec) return rtf.format(Math.round(diffSec / sec), unit);
  }
  return t("act_just_now");
}

// "Added 3 days ago · Requested 2 hours ago": shows the book and its owner are active.
export function activityHtml(book) {
  const parts = [];
  const exact = (ms) => new Date(ms).toLocaleString(currentLang === "ja" ? "ja-JP" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  if (book.createdAt) {
    const ms = toMillis(book.createdAt);
    parts.push(`<span title="${escapeHtml(exact(ms))}">${escapeHtml(t("act_listed"))} ${escapeHtml(timeAgo(ms))}</span>`);
  }
  const key = `act_${book.lastEvent}`;
  if (book.lastEvent && book.lastEvent !== "listed" && book.lastEventAt && I18N[currentLang][key]) {
    const ms = toMillis(book.lastEventAt);
    parts.push(`<span title="${escapeHtml(exact(ms))}">${escapeHtml(t(key))} ${escapeHtml(timeAgo(ms))}</span>`);
  }
  return parts.join(" · ");
}

// Message for a failed save: a timeout gets "reload and try again".
export function saveErrorText(err) {
  return t(err?.code === "timeout" ? "err_timeout" : "err_save_failed");
}

// Book data comes from the database and can be written by any member, so it
// must never be inserted into the page as raw HTML.
export function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// A stored time in ms, or null while the server is still writing it.
export function toMillisOrNull(v) {
  if (typeof v === "number") return v;
  if (v && (typeof v.toMillis === "function" || typeof v.seconds === "number")) return toMillis(v);
  return null;
}

export function exactTime(ms) {
  return new Date(ms).toLocaleString(currentLang === "ja" ? "ja-JP" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
}

// Fill a message template like "Hello {name}".
export function fillTemplate(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? "");
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
  }
  showToast(t("share_copied_title"), text);
}
