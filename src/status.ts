// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Confirming a book's status (handed over, returned, passed along...) and
// telling the waitlist when it is back.

import { doc, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { currentUser, db } from "./firebase";
import { addBookEvent } from "./history";
import { t } from "./i18n";
import { callMailHelper } from "./mail";
import { currentMember, ownsBook } from "./member";
import { renderMyPage } from "./mypage";
import { renderBooks } from "./shelf";
import { withTimeout } from "./util";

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
  // A named Pass Along recipient can claim the book while relisting it.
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
          ...(isLendBook ? { updatedAt: nowTs } : {})
        });
      }
      if (handover) {
        batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", String(book.id)), {
          ownerMemberId: member.id,
          ownerEmail: member.email,
          holderSince: serverTimestamp(),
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

  return { ok: true, isCheckInFlag };
}
