// @ts-nocheck  -- member site code, like the other src/*.ts modules
// Status messages on the member site: the conversation card (one line on
// where it stands, the messages, reply box) shown to the member who sent it (My page → Requests)
// and to the book's owner (Notifications), and saving replies / resolving.
// The organizer's side is on the admin page. Data: src/reportThread.ts.

import { arrayUnion, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { appId } from "./config";
import { db } from "./firebase";
import { t } from "./i18n";
import { statusLabel } from "./mypage";
import { REPORTS, reportProgress } from "./reportThread";
import { showToast } from "./ui";
import { escapeHtml, exactTime, fillTemplate, isOffline, saveErrorText, timeAgo, withTimeout } from "./util";

const reportRef = (id) => doc(db, "artifacts", appId, "public", "data", REPORTS, String(id));

// Who wrote a message, as this viewer sees it. The owner only ever sees "Member".
function who(from, viewer) {
  if (from === viewer) return t("rep_you");
  return from === "owner" ? t("rep_owner") : from === "admin" ? t("rep_admin") : t("rep_member");
}

function statusLine(p, viewer) {
  if (p.status === "resolved") {
    const by = who(p.resolvedBy, viewer);
    return p.fixedStatus
      ? fillTemplate(t("rep_status_fixed"), { status: statusLabel(p.fixedStatus) })
      : fillTemplate(t("rep_status_resolved"), { who: by });
  }
  if (p.status === "replied") {
    return p.lastFrom === viewer ? t("rep_status_waiting_other") : fillTemplate(t("rep_status_replied"), { who: who(p.lastFrom, viewer) });
  }
  // The member wrote last.
  return viewer === "member" ? t("rep_status_waiting_member") : t("rep_status_waiting_you");
}

// Which fold-outs are open (My page redraws on every change). "toggle"
// doesn't bubble, so it's listened to while capturing (initReports).
export const openReportLists = new Set();

/**
 * One fold-out line for status messages: the title with the count and where
 * the latest stands; the conversations inside. Closed until opened.
 */
export function reportFoldHtml(reports, viewer, key, titleKey = "my_reports_title") {
  if (!reports.length) return "";
  const latest = reportProgress(reports[0]);
  const chip = t(latest.status === "resolved" ? "rep_chip_fixed" : latest.status === "replied" ? "rep_chip_replied" : "rep_chip_waiting");
  const open = openReportLists.has(String(key)) ? " open" : "";
  return `<details class="my-reports"${open} data-reports-for="${escapeHtml(String(key))}">
      <summary><span>${escapeHtml(t(titleKey))} (${reports.length})</span><span class="rep-chip rep-chip-${latest.status}">${escapeHtml(chip)}</span></summary>
      ${reports.map((rep) => reportCardHtml(rep, viewer)).join("")}
    </details>`;
}

/** The whole card for one status message, for viewer "member" or "owner". */
export function reportCardHtml(rep, viewer) {
  if (!rep?.id) return "";
  const p = reportProgress(rep);
  const id = escapeHtml(rep.id);
  const messages = (rep.messages || [])
    .map((m) => `<li class="rep-msg from-${escapeHtml(m.from)}${m.from === viewer ? " is-mine" : ""}">
        <p class="rep-meta"><b>${escapeHtml(who(m.from, viewer))}</b> · <span title="${escapeHtml(exactTime(m.at))}">${escapeHtml(timeAgo(m.at))}</span></p>
        <p class="rep-text">${escapeHtml(m.text)}</p></li>`)
    .join("");
  const open = p.status !== "resolved";
  const form = open
    ? `<div class="rep-form">
        <label for="rep-text-${id}" class="sr-only">${escapeHtml(t("rep_reply_label"))}</label>
        <textarea id="rep-text-${id}" rows="2" maxlength="1000" placeholder="${escapeHtml(t("rep_reply_ph"))}"></textarea>
        <div class="book-actions">
          <button type="button" class="book-btn-secondary cursor-pointer" data-report-action="reply" data-report-id="${id}" data-report-role="${viewer}">${escapeHtml(t("rep_btn_reply"))}</button>
          <button type="button" class="book-btn-link cursor-pointer" data-report-action="resolve" data-report-id="${id}" data-report-role="${viewer}">${escapeHtml(t("rep_btn_resolve"))}</button>
        </div>
      </div>`
    : "";
  // The message's own progress: Sent → Replied → Closed.
  const steps = [
    ["rep_step_sent", p.sentAt],
    ["rep_step_replied", p.repliedAt],
    ["rep_step_closed", p.resolvedAt]
  ]
    .map(([key, at]) => `<li class="rep-step${at ? " is-done" : ""}"><span class="rep-dot" aria-hidden="true"></span><span class="rep-step-label">${escapeHtml(t(key))}</span>${
      at ? `<span class="rep-time" title="${escapeHtml(exactTime(at))}">${escapeHtml(timeAgo(at))}</span>` : ""
    }</li>`)
    .join("");
  return `<div class="rep-card rep-${p.status}" data-report="${id}">
      <ol class="rep-steps" aria-label="${escapeHtml(t("rep_steps_label"))}">${steps}</ol>
      <p class="rep-status">${escapeHtml(statusLine(p, viewer))}</p>
      <ul class="rep-msgs">${messages}</ul>
      ${form}
    </div>`;
}

// Reply or resolve, from a card's buttons.
async function onReportAction(btn) {
  const id = btn.dataset.reportId;
  const role = btn.dataset.reportRole === "owner" ? "owner" : "member";
  if (!db || !id) return;
  if (isOffline()) {
    showToast(t("my_err_title"), t("err_offline"));
    return;
  }
  let changes;
  if (btn.dataset.reportAction === "reply") {
    const text = (document.getElementById(`rep-text-${id}`)?.value || "").trim().slice(0, 1000);
    if (!text) {
      showToast(t("my_err_title"), t("rep_err_empty"));
      return;
    }
    changes = { messages: arrayUnion({ from: role, text, at: Date.now() }), updatedAt: serverTimestamp() };
  } else {
    changes = { state: "resolved", resolvedAt: serverTimestamp(), resolvedBy: role, updatedAt: serverTimestamp() };
  }
  btn.disabled = true;
  try {
    await withTimeout(updateDoc(reportRef(id), changes));
    showToast(t("my_status_updated"), t(btn.dataset.reportAction === "reply" ? "rep_sent" : "rep_resolved_toast"), { showLogo: true });
  } catch (err) {
    btn.disabled = false;
    showToast(t("my_err_title"), saveErrorText(err));
  }
}

// The owner has seen a status message about their book (once per message).
const seenMarked = new Set();
export function markReportsSeenByOwner(reports) {
  if (!db) return;
  for (const rep of reports) {
    if (!rep?.id || rep.state === "resolved" || rep.seenByOwnerAt || seenMarked.has(rep.id)) continue;
    seenMarked.add(rep.id);
    updateDoc(reportRef(rep.id), { seenByOwnerAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch((err) =>
      console.warn("Could not mark the status message as seen:", err?.code || err)
    );
  }
}

/** The owner changed the book's status: close its open messages (best effort). */
export function closeReportsForBook(reports) {
  for (const rep of reports) {
    updateDoc(reportRef(rep.id), { state: "resolved", resolvedAt: serverTimestamp(), resolvedBy: "owner", updatedAt: serverTimestamp() }).catch((err) =>
      console.warn("Could not close the status message:", err?.code || err)
    );
  }
}

/** Wire the reply / resolve buttons (once, on page start). */
let wired = false;
export function initReports() {
  if (wired) return;
  wired = true;
  document.addEventListener(
    "toggle",
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLDetailsElement) || !el.dataset.reportsFor) return;
      if (el.open) openReportLists.add(el.dataset.reportsFor);
      else openReportLists.delete(el.dataset.reportsFor);
    },
    true
  );
  document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-report-action]");
    if (btn) onReportAction(btn);
  });
}
