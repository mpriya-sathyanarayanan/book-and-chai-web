// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Confirming a book's status (handed over, returned, passed along...) and
// telling the waitlist when it is back.

import { myOpenReportFor, myRequestOn } from "./myrequests";
import { doc, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { currentUser, db } from "./firebase";
import { addBookEvent } from "./history";
import { t } from "./i18n";
import { requireLogin } from "./login";
import { callMailHelper, sendCircleEmail } from "./mail";
import { currentMember, ownsBook } from "./member";
import { loginExpired, myBorrowing, renderMyPage, statusLabel } from "./mypage";
import { isMyBook, renderBooks } from "./shelf";
import { appState } from "./state";
import { closeModal, hideInlineError, openModal, showInlineError, showToast } from "./ui";
import { fillTemplate, isOffline, saveErrorText, withTimeout } from "./util";
import { emailOn } from "./emailSwitches";

// Report status: the member whose request is live (waiting for the owner)
// tells the owner and the organizer that its status looks wrong. Nobody else
// can report on a book, so there is one clear conversation. Owners change
// their own books' status on My page, so on their own book this shows a
// link there instead.
export function openConfirmStatusModal(bookId) {
  const book = appState.books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  if (!currentMember) {
    requireLogin("login_reason_confirm", () => openConfirmStatusModal(bookId));
    return;
  }
  document.getElementById("confirm-book-id").value = String(book.id);
  document.getElementById("confirm-modal-title").textContent = book.title;
  document.getElementById("confirm-modal-meta").textContent = fillTemplate(t("conf_meta"), { owner: book.owner || "", status: statusLabel(book.status) });
  hideInlineError("confirm-error");
  const own = isMyBook(book);
  const notMine = !own && myRequestOn(book) !== "live";
  document.getElementById("confirm-own-note")?.classList.toggle("hidden", !own);
  document.getElementById("confirm-not-requester")?.classList.toggle("hidden", !notMine);
  document.getElementById("confirm-form")?.classList.toggle("hidden", own || notMine);
  openModal("confirm-status-modal");
}

export async function submitConfirmStatus(event) {
  event.preventDefault();
  const bookId = String(document.getElementById("confirm-book-id").value);
  const note = document.getElementById("confirm-note").value.trim().slice(0, 500);
  const book = appState.books.find((b) => String(b.id) === bookId);
  if (!book || isMyBook(book)) return;
  if (!currentMember) {
    requireLogin("login_reason_confirm", () => openConfirmStatusModal(bookId));
    return;
  }
  // Only the member whose request is waiting reports on it.
  if (myRequestOn(book) !== "live") {
    showInlineError("confirm-error", "confirm-error-text", t("conf_not_requester"), false);
    return;
  }
  if (!note) {
    showInlineError("confirm-error", "confirm-error-text", t("conf_err_note_required"), false);
    return;
  }
  // One open message per book: wait until the previous one is closed.
  if (myOpenReportFor(bookId)) {
    showInlineError("confirm-error", "confirm-error-text", t("conf_err_open_report"), false);
    return;
  }
  if (isOffline()) {
    showInlineError("confirm-error", "confirm-error-text", t("err_offline"), false);
    return;
  }
  hideInlineError("confirm-error");
  const btn = event.target.querySelector("button[type='submit']");
  if (btn) btn.disabled = true;
  const mine = myBorrowing().find((r) => String(r.bookId) === String(book.id) && r.type !== "Waitlist");
  const result = await applyStatusChange({ book, action: "flag-checkin", member: currentMember, note, requestId: mine?.id || "" });
  if (btn) btn.disabled = false;
  if (!result.ok) {
    if (result.err?.code === "permission-denied" && (await loginExpired())) {
      closeModal("confirm-status-modal");
      return;
    }
    showInlineError("confirm-error", "confirm-error-text", result.error === "connection" ? t("err_connection") : saveErrorText(result.err), false);
    return;
  }
  showToast(t("conf_checkin_title"), t("conf_checkin_logged"));
  event.target.reset();
  closeModal("confirm-status-modal");
}

// The book is back on the shelf: the circle's mail helper emails everyone on
// its waitlist (first come, first served; they request it from My page).
// Only the helper can see waitlisters' addresses; it checks that this member
// owns the book and that it really just became Available. Best effort:
// returns how many were emailed.
async function notifyWaitlist(book) {
  const res = await callMailHelper("available", { bookId: String(book.id) });
  return res?.ok ? Number(res.sent) || 0 : 0;
}

// onWaitlistEmailed(n): called later, when the mail helper has emailed the
// waitlist of a book that just became Available. The change itself is
// reported as done without waiting for that (the helper can take seconds).
// requestId (status messages): the member's own request the message is
// about (still waiting, or handed over to them); the rules check it.
// adminFollowUp: false for "I've returned it" (a note to the owner, not a
// question for the organizer).
export async function applyStatusChange({ book, action, member, recipientEmail = "", note = "", onWaitlistEmailed = null, handoverRequestId = "", requestId = "", adminFollowUp = true }) {
  const isCheckInFlag = action === "flag-checkin";
  const isLendBook = book.tier !== "pass-along";
  // The member's email was already checked against their ID. Only the
  // owner can read the book's private record, so that read is the owner check.
  const owns = await ownsBook(book, member);
  const isOwner = owns === true;

  if (!isCheckInFlag && isLendBook && !isOwner) {
    return { ok: false, error: owns === false ? "lend_owner_only" : "connection" };
  }

  // Work out the new values without touching the shelf until they're saved.
  // Borrower emails are recorded only in the admin-only confirmation.
  const updated = { status: book.status, owner: book.owner };
  // Only the owner records the borrower's email (organizer-only record).
  if (action !== "mark-borrowed" || !isOwner) recipientEmail = "";
  // Pass Along handover: whoever marks the book Available again becomes its holder.
  let handover = false;
  let eventType = "";
  if (action === "mark-borrowed") {
    updated.status = "Borrowed";
    eventType = "handed_over";
  } else if (action === "mark-available") {
    updated.status = "Available";
    eventType = book.status === "Borrowed" ? (isLendBook ? "returned" : "passed_along") : "available";
    handover = !isLendBook && !isOwner && book.status !== "Available";
    if (handover) {
      updated.owner = member.name || book.owner;
    }
  }
  // Nothing to change (e.g. marking an Available book Available): the rules
  // only accept a stamp with a real move, so say so instead of saving.
  if (!isCheckInFlag && updated.status === book.status) {
    return { ok: false, error: "same_status" };
  }

  const nowTs = Date.now();
  const confId = `${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
  const failed = (err, what) => {
    console.error(what, err?.code, err?.message, err);
    return { ok: false, error: "save", err };
  };

  if (!db || !currentUser) return failed(new Error("database unavailable"), "Status update skipped:");

  const confirmation = {
    bookId: String(book.id),
    bookTitle: book.title,
    tier: book.tier || "lend",
    actionType: isCheckInFlag ? "checkin_flag" : action,
    followUpRequired: isCheckInFlag && adminFollowUp,
    followUpNote: isCheckInFlag ? note || "Admin needs to follow up" : "",
    newStatus: updated.status,
    verifiedByEmail: member.email,
    memberId: member.id,
    recipientEmail,
    confirmedAt: nowTs
  };
  const confRef = doc(db, "artifacts", appId, "public", "data", "confirmations", confId);

  if (isCheckInFlag) {
    // For a check-in flag the confirmation IS the action; its history step goes with it.
    try {
      const batch = writeBatch(db);
      batch.set(confRef, confirmation);
      // What the owner sees on My page: the note, not who sent it.
      batch.set(doc(db, "artifacts", appId, "public", "data", "checkin_notes", confId), {
        bookId: String(book.id),
        note,
        at: serverTimestamp()
      });
      // The sender's own copy, listed on their My page → Requests.
      batch.set(doc(db, "artifacts", appId, "public", "data", "my_reports", confId), {
        bookId: String(book.id),
        bookTitle: book.title,
        memberId: member.id,
        note,
        at: serverTimestamp(),
        requestId: String(requestId)
      });
      // One open message per book: my mark points at this one until it's closed.
      batch.set(doc(db, "artifacts", appId, "public", "data", "report_marks", `${book.id}_${member.id}`), {
        bookId: String(book.id),
        memberId: member.id,
        reportId: confId
      });
      // The conversation (member, owner, organizer), with no Member ID in it.
      batch.set(doc(db, "artifacts", appId, "public", "data", "reports", confId), {
        bookId: String(book.id),
        bookTitle: book.title,
        state: "open",
        messages: [{ from: "member", text: note, at: Date.now() }],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      addBookEvent(batch, book.id, "checkin", confId);
      await withTimeout(batch.commit());
    } catch (err) {
      return failed(err, "Cloud check-in flag error:");
    }
  } else {
    try {
      const bookRef = doc(db, "artifacts", appId, "public", "data", "books", String(book.id));
      const activity = { lastEvent: action === "mark-borrowed" ? "borrowed" : "available", lastEventAt: serverTimestamp() };
      // Back on the shelf: a new waitlist round starts now (see waitlist_marks).
      if (updated.status === "Available") activity.availableAt = serverTimestamp();
      const batch = writeBatch(db);
      batch.update(bookRef, { ...updated, ...activity });
      // Handed over: record which request it went to. A Pass Along reader's
      // page then claims it (it moves to their My books; see claimHandedToMe).
      // Lend books record it too: it tells the rules who has the book.
      if (action === "mark-borrowed" && isOwner && handoverRequestId) {
        batch.update(doc(db, "artifacts", appId, "public", "data", "book_contacts", String(book.id)), {
          handoverRequestId: String(handoverRequestId),
          updatedAt: nowTs
        });
      }
      if (handover) {
        batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", String(book.id)), {
          ownerMemberId: member.id,
          ownerEmail: member.email,
          updatedAt: nowTs
        });
      }
      addBookEvent(batch, book.id, eventType);
      await withTimeout(batch.commit());
    } catch (err) {
      return failed(err, "Cloud status sync error:");
    }
    const becameAvailable = updated.status === "Available" && book.status !== "Available";
    Object.assign(book, updated);
    renderBooks();
    renderMyPage();

    try {
      await withTimeout(setDoc(confRef, confirmation));
    } catch (err) {
      console.error("Cloud confirmation log error:", err?.code, err?.message, err);
    }
    if (becameAvailable) {
      notifyWaitlist(book).then((n) => {
        if (n && onWaitlistEmailed) onWaitlistEmailed(n);
      });
    }
  }

  // The note to the circle inbox goes in the background too.
  emailStatusToCircle({ book, member, recipientEmail, note });

  return { ok: true, isCheckInFlag };
}

async function emailStatusToCircle({ book, member, recipientEmail, note }) {
  if (!(await emailOn("status_copy"))) return;
  await sendCircleEmail({
    subject: `Status: ${book.title} → ${book.status}`,
    intro: `${member.name || member.id} updated a book's status.`,
    rows: [["Book", book.title], ["New status", book.status], ["By", `${member.name || ""} (${member.id})`], ["Their email", member.email], ["Borrower email", recipientEmail], ["Note", note]],
    replyTo: member.email
  });
}
