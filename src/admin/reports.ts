// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: the follow-up panel (members' status reports and their
// conversations), fixing a book's status, and the waitlist email.
import { doc, getDoc, updateDoc, writeBatch, serverTimestamp, arrayUnion } from "firebase/firestore";
import { EMAIL_SWITCHES_DOC, defaultSwitch } from "../emailSwitchList";
import { REPORTS, reportProgress } from "../reportThread";
import { db, auth, APP_ID, ADMIN_EMAIL, DB_ENV, store, showToast, fmtDate, esc } from "./context";
import { reportFor, openFollowUps } from "./records";

// ---------- Status message conversations ----------
// The member who reported, the book's owner and the organizer (here).
// See src/reportThread.ts.
export const adminSeenMarked = new Set();
export const reportRef = (id) => doc(db, "artifacts", APP_ID, "public", "data", REPORTS, String(id));
export const attrValue = (v) => String(v).replace(/["\\]/g, "\\$&");
export const WHO = { member: "Member", owner: "Owner", admin: "You (organizer)" };
export function renderFollowUpPanel() {
  const items = openFollowUps();
  document.getElementById("followup-panel").classList.toggle("hidden", items.length === 0);
  document.getElementById("followup-list").innerHTML = items.map((c) => {
    const rep = reportFor(c.id);
    const book = store.shelfBooks.find((b) => String(b.id) === String(c.bookId));
    return `
    <li class="py-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p><span class="font-semibold text-[#121a2e]">${esc(c.bookTitle)}</span> <span class="text-[#5f6577]">— shelf shows “${esc(book?.status || c.newStatus || "—")}”</span></p>
          <p class="text-[11px] text-[#5f6577] mt-0.5">Reported by ${esc(c.memberId || "—")} (${esc(c.verifiedByEmail || "no email")}) on ${fmtDate(c.confirmedAt)}</p>
        </div>
        ${rep ? adminReportProgressHtml(rep) : ""}
      </div>
      ${rep ? adminReportThreadHtml(rep) : c.followUpNote && c.followUpNote !== "Admin needs to follow up" ? `<p class="text-[11px] text-[#121a2e] mt-1">“${esc(c.followUpNote)}”</p>` : ""}
      <div class="mt-2 flex flex-wrap items-center gap-2">
        ${rep ? `<textarea data-report-text="${esc(c.id)}" rows="1" maxlength="1000" placeholder="Reply to the member and the owner…" class="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-[#e4e6ee] text-xs"></textarea>
        <button data-report-reply="${esc(c.id)}" class="bc-btn-outline px-2.5 py-1 text-[11px] font-medium cursor-pointer">Send reply</button>` : ""}
        <span class="inline-flex items-center gap-1.5">
          <select data-report-fix-status="${esc(c.id)}" class="px-2 py-1 rounded-lg border border-[#e4e6ee] text-[11px]" aria-label="Correct status">
            ${fixTargets(book?.status).map((st) => `<option value="${st}">${st}</option>`).join("")}
          </select>
          <button data-report-fix="${esc(c.id)}" data-book-id="${esc(c.bookId)}" class="bc-btn-primary px-2.5 py-1 text-[11px] font-medium cursor-pointer">Fix status &amp; close</button>
        </span>
        <button data-resolve-followup="${esc(c.id)}" class="bc-btn-outline px-2.5 py-1 text-[11px] font-medium cursor-pointer">Mark fixed</button>
      </div>
    </li>`;
  }).join("");
  // Record that the organizer has seen the message.
  for (const c of items) {
    const rep = reportFor(c.id);
    if (rep && !rep.seenByAdminAt && !adminSeenMarked.has(rep.id)) {
      adminSeenMarked.add(rep.id);
      updateDoc(reportRef(rep.id), { seenByAdminAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch((err) =>
        console.warn("Could not mark the report as seen:", err?.code || err));
    }
  }
}
export function adminReportProgressHtml(rep) {
  const p = reportProgress(rep);
  const now = p.status === "waiting" ? "Waiting for a reply" : p.status === "replied" ? `${WHO[p.lastFrom] || "Someone"} replied` : "Closed";
  return `<div class="text-[11px]"><span class="px-2 py-0.5 rounded-full bg-[#eceff6] text-[#1e2a4a]">${now}</span></div>`;
}
export function adminReportThreadHtml(rep) {
  return `<ul class="mt-2 space-y-1.5">${(rep.messages || [])
    .map((m) => `<li class="text-[11px] ${m.from === "admin" ? "pl-6" : ""}"><span class="font-semibold text-[#121a2e]">${WHO[m.from] || m.from}</span> <span class="text-[#5f6577]">· ${fmtDate(m.at)}</span><p class="text-[#121a2e]">“${esc(m.text)}”</p></li>`)
    .join("")}</ul>`;
}
// Statuses the organizer can fix a book to: real moves from where it is
// now. "Requested" is never offered (it needs a member's request).
export function fixTargets(current) {
  if (current === "Requested") return ["Available", "Borrowed"];
  if (current === "Borrowed") return ["Available"];
  return ["Borrowed"];
}

// A status fix that behaves like a member's change: the book's activity
// stamp and history step, the start of a new waitlist round when it's
// Available again, and the "available again" email to its waitlist.
export async function fixBookStatus(bookId, status) {
  const book = store.shelfBooks.find((b) => String(b.id) === String(bookId));
  const from = book?.status || "";
  const passAlong = book?.tier === "pass-along";
  const type = status === "Borrowed" ? "handed_over" : from === "Borrowed" ? (passAlong ? "passed_along" : "returned") : "available";
  const base = ["artifacts", APP_ID, "public", "data", "books", String(bookId)];
  const batch = writeBatch(db);
  batch.update(doc(db, ...base), {
    status,
    lastEvent: status === "Borrowed" ? "borrowed" : "available",
    lastEventAt: serverTimestamp(),
    ...(status === "Available" ? { availableAt: serverTimestamp() } : {})
  });
  batch.set(doc(db, ...base, "events", `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`), { type, at: serverTimestamp() });
  // Requested → Borrowed: record which request it went to (the book's live
  // request), like a member's handover. The requester then sees "With
  // you" (and "I've returned it"); a Pass Along book moves to them.
  if (from === "Requested" && status === "Borrowed") {
    const live = store.requests
      .filter((r) => String(r.bookId) === String(bookId) && r.type !== "Waitlist" && !r.cancelledAt)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
    if (live && store.bookContacts.some((c) => String(c.id) === String(bookId))) {
      batch.update(doc(db, "artifacts", APP_ID, "public", "data", "book_contacts", String(bookId)), { handoverRequestId: live.id, updatedAt: Date.now() });
    }
  }
  await batch.commit();
  if (status === "Available") await emailWaitlistAsAdmin(bookId);
}

// The mail helper emails the book's waitlist (it checks this is the
// organizer and that the book just became Available), if the
// "Book available again" switch is on for this site.
export async function emailWaitlistAsAdmin(bookId) {
  const url = import.meta.env.VITE_MAIL_HELPER_URL || "";
  if (!url || !auth.currentUser) return;
  try {
    const sw = await getDoc(doc(db, "artifacts", APP_ID, "public", "data", ...EMAIL_SWITCHES_DOC));
    const saved = sw.exists() ? sw.data().helper_available : undefined;
    if (!(typeof saved === "boolean" ? saved : defaultSwitch("helper_available", DB_ENV))) return;
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "available_admin", idToken, bookId: String(bookId) })
    });
    const out = await res.json().catch(() => ({}));
    if (out?.ok && out.sent) showToast(`Emailed ${out.sent} member(s) on the waitlist.`);
  } catch (err) {
    console.warn("Waitlist email failed:", err);
  }
}

export async function closeReport(id, changes = {}) {
  const rep = reportFor(id);
  const writes = [
    updateDoc(doc(db, "artifacts", APP_ID, "public", "data", "confirmations", id), {
      followUpResolved: true,
      resolvedAt: Date.now(),
      resolvedBy: ADMIN_EMAIL
    })
  ];
  if (rep && rep.state !== "resolved") {
    writes.push(updateDoc(reportRef(id), { state: "resolved", resolvedAt: serverTimestamp(), resolvedBy: "admin", updatedAt: serverTimestamp(), ...changes }));
  }
  await Promise.all(writes);
}
document.addEventListener("click", async (e) => {
  const replyBtn = e.target.closest("[data-report-reply]");
  const fixBtn = e.target.closest("[data-report-fix]");
  if (!replyBtn && !fixBtn) return;
  const btn = replyBtn || fixBtn;
  btn.disabled = true;
  try {
    if (replyBtn) {
      const id = replyBtn.dataset.reportReply;
      const box = document.querySelector(`[data-report-text="${attrValue(id)}"]`);
      const text = (box?.value || "").trim().slice(0, 1000);
      if (!text) {
        btn.disabled = false;
        return showToast("Write a reply first.");
      }
      await updateDoc(reportRef(id), { messages: arrayUnion({ from: "admin", text, at: Date.now() }), updatedAt: serverTimestamp() });
      showToast("Reply sent. The member and the owner will see it on My page.");
    } else {
      // Fix the book's status, then close the conversation: the member and
      // the owner each get a notification on My page.
      const id = fixBtn.dataset.reportFix;
      const select = document.querySelector(`[data-report-fix-status="${attrValue(id)}"]`);
      const status = select?.value || "Available";
      await fixBookStatus(fixBtn.dataset.bookId, status);
      // The member and the owner see "The organizer changed the status
      // to …" in their own language (from fixedStatus), so no extra message.
      await closeReport(id, { fixedStatus: status });
      showToast(`Status fixed to ${status} and the report closed. The member and the owner have been notified.`);
    }
  } catch (err) {
    btn.disabled = false;
    showToast(`Failed: ${err.message}`);
  }
});

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-resolve-followup]");
  if (!btn) return;
  btn.disabled = true;
  try {
    await closeReport(btn.dataset.resolveFollowup);
    showToast("Marked fixed. The member and the owner will see it on My page.");
  } catch (err) {
    btn.disabled = false;
    showToast(`Failed to resolve follow-up: ${err.message}`);
  }
});
