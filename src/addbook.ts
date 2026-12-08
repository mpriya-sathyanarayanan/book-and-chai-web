// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Adding a book to the shelf.

import { findCopies } from "./bookMatch";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { sendCircleEmail } from "./mail";
import { currentUser, db } from "./firebase";
import { addBookEvent } from "./history";
import { t } from "./i18n";
import { ownsBook, verifyExistingMember } from "./member";
import { showSharePanel } from "./share";
import { COVER_PALETTES } from "./shelf";
import { appState } from "./state";
import { hideInlineError, showInlineError } from "./ui";
import { fillTemplate, isOffline, saveErrorText, withTimeout } from "./util";
import { emailOn } from "./emailSwitches";

export async function submitNewBook(event) {
  event.preventDefault();
  const memberId = document.getElementById("new-member-id").value.trim().toUpperCase();
  const ownerEmail = document.getElementById("new-owner-email").value.trim().toLowerCase();

  if (isOffline()) {
    showInlineError("add-id-error", "add-id-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(memberId, ownerEmail);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("add-id-error", "add-id-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("add-id-error", "add-id-error-text", t("err_connection"), false);
    } else {
      showInlineError("add-id-error", "add-id-error-text", t("err_member_not_found"), true);
    }
    return;
  }

  hideInlineError("add-id-error");

  const title = document.getElementById("new-title").value.trim();
  const author = document.getElementById("new-author").value.trim();
  // Another member's copy of the same book is fine (a second copy to lend);
  // this member listing the same book again is not.
  for (const copy of findCopies(appState.books, title, author)) {
    if ((await ownsBook(copy, { id: memberId })) === true) {
      showInlineError("add-id-error", "add-id-error-text", fillTemplate(t("add_err_duplicate"), { title: copy.title }), false);
      return;
    }
  }
  const tier = document.getElementById("new-tier").value;
  const city = document.getElementById("new-city").value.trim();
  const owner = document.getElementById("new-owner").value.trim();
  const note =
    document.getElementById("new-note").value.trim() ||
    "Clean copy — happy to share with fellow readers in the circle.";

  const coverBg = COVER_PALETTES[appState.books.length % COVER_PALETTES.length];

  const bookId = String(Date.now());
  const newBook = {
    id: bookId,
    title,
    author,
    tier,
    genre: tier === "pass-along" ? "Pass Along" : "Lend · 30d",
    city,
    owner, // display name only: email and Member ID go to the private book_contacts
    status: "Available",
    coverBg,
    note,
    createdAt: Date.now(),
    lastEvent: "listed",
    lastEventAt: serverTimestamp()
  };

  // Save first; the live shelf listener shows the book once it's stored.
  try {
    if (!db || !currentUser) throw new Error("database unavailable");
    const batch = writeBatch(db);
    batch.set(doc(db, "artifacts", appId, "public", "data", "books", bookId), newBook);
    batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", bookId), {
      ownerMemberId: memberId,
      ownerEmail,
      updatedAt: Date.now()
    });
    addBookEvent(batch, bookId, "listed");
    await withTimeout(batch.commit());
  } catch (err) {
    console.error("Cloud new book error:", err?.code, err?.message, err);
    showInlineError("add-id-error", "add-id-error-text", saveErrorText(err), false);
    return;
  }

  event.target.reset();
  showSharePanel(bookId, title);

  // A note to the circle inbox (EmailJS), after the share panel is up so it
  // never delays it.
  void (async () => {
    if (!(await emailOn("addbook_copy"))) return;
    await sendCircleEmail({
      subject: `New book: ${title}`,
      intro: `${owner} added a book to the shelf.`,
      rows: [["Title", title], ["Author", author], ["Tier", tier], ["City", city], ["Owner", owner], ["Member ID", memberId], ["Owner email", ownerEmail], ["Note", note]],
      replyTo: ownerEmail
    });
  })();
}
