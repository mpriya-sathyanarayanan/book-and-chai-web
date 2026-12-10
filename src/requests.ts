// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Requesting a book (Request / Pass Along form).

import { doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { currentUser, db } from "./firebase";
import { addBookEvent, eventCache } from "./history";
import { t } from "./i18n";
import { requireLogin } from "./login";
import { callMailHelper } from "./mail";
import { currentMember, ownsBook, verifyExistingMember } from "./member";
import { openMyPage } from "./mypage";
import { otherAvailableCopy, renderBooks } from "./shelf";
import { appState } from "./state";
import { hideInlineError, openModal, showInlineError, showToast } from "./ui";
import { fillTemplate, isOffline, saveErrorText, withTimeout } from "./util";
import { myRequestOn, onWaitlistFor } from "./myrequests";

export function renderRequestBookMeta() {
  const bookId = document.getElementById("req-book-id")?.value;
  const book = appState.books.find((entry) => String(entry.id) === bookId);
  const meta = document.getElementById("req-modal-meta");
  if (book && meta) {
    meta.textContent = fillTemplate(t("req_book_meta"), {
      author: book.author, owner: book.owner, city: book.city
    });
  }
}

export async function openRequestModal(bookId) {
  const book = appState.books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  if (!currentMember) {
    requireLogin(book.status === "Available" ? "login_reason_request" : "login_reason_waitlist", () => openRequestModal(bookId));
    return;
  }
  const member = currentMember;
  const owner = await ownsBook(book, member);
  if (currentMember?.id !== member.id) return;
  if (owner === null) {
    showToast(t("err_save_failed"), t("err_connection"));
    return;
  }
  if (owner) {
    openMyPage("books", bookId);
    return;
  }

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  if (reqForm) reqForm.classList.remove("hidden");
  if (reqSentBox) reqSentBox.classList.add("hidden");
  hideInlineError("req-id-error");

  document.getElementById("req-book-id").value = String(book.id);
  document.getElementById("req-modal-title").textContent = book.title;
  renderRequestBookMeta();

  renderRequestAction(book);
  const handoffEl = document.getElementById("req-handoff");
  if (handoffEl) {
    handoffEl.value =
      book.city === "Nationwide Mail"
        ? "Japan Post Mail (Click Post ¥185 - Receiver Pays)"
        : "Local Station Handoff (Free)";
  }
  updateRequestStationField();
  openModal("request-modal");
}

function renderRequestAction(book) {
  const isAvailable = book.status === "Available";
  const form = document.getElementById("req-form");
  if (form) form.dataset.requestType = isAvailable ? "Request" : "Waitlist";
  const eyebrowEl = document.getElementById("req-modal-eyebrow");
  const btnTextEl = document.getElementById("req-submit-btn-text");
  if (eyebrowEl) {
    eyebrowEl.textContent = isAvailable ? t("req_eyebrow_request") : t("req_eyebrow_waitlist");
  }
  if (btnTextEl) {
    btnTextEl.textContent = isAvailable ? t("req_btn_request") : t("req_btn_waitlist");
  }

  // Joining a waitlist while another member's copy (one or more) is on the
  // shelf and available: a message to check the shelf. Joining stays possible.
  document.getElementById("req-other-copy")?.classList.toggle("hidden", isAvailable || !otherAvailableCopy(book));
}

export function updateRequestStationField() {
  const handoffEl = document.getElementById("req-handoff");
  const stationInputEl = document.getElementById("req-station");
  if (!handoffEl || !stationInputEl) return;

  const isJapanPost = handoffEl.value.includes("Japan Post Mail");

  if (isJapanPost) {
    stationInputEl.value = "";
    stationInputEl.disabled = true;
    stationInputEl.required = false;
    stationInputEl.classList.add("opacity-50", "bg-stone-100", "cursor-not-allowed");
  } else {
    stationInputEl.disabled = false;
    stationInputEl.required = true;
    stationInputEl.classList.remove("opacity-50", "bg-stone-100", "cursor-not-allowed");
  }
}

// After a refused request: true if the book is no longer Available on the
// server (another member requested it first).
async function bookWasTaken(bookId) {
  try {
    const snap = await withTimeout(getDoc(doc(db, "artifacts", appId, "public", "data", "books", String(bookId))));
    return snap.exists() && snap.data().status !== "Available";
  } catch {
    return false;
  }
}

export async function submitBookRequest(event) {
  event.preventDefault();
  const bookId = String(document.getElementById("req-book-id").value);
  const intendedType = document.getElementById("req-form")?.dataset.requestType;
  const requesterMemberId = document.getElementById("req-member-id").value.trim().toUpperCase();
  const memberName = document.getElementById("req-member-name").value.trim();
  const contact = document.getElementById("req-contact").value.trim().toLowerCase();
  const handoff = document.getElementById("req-handoff").value;
  const station = document.getElementById("req-station").value.trim() || "Japan Post Mail";

  if (isOffline()) {
    showInlineError("req-id-error", "req-id-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(requesterMemberId, contact);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("req-id-error", "req-id-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("req-id-error", "req-id-error-text", t("err_connection"), false);
    } else {
      showInlineError("req-id-error", "req-id-error-text", t("err_member_not_found"), true);
    }
    return;
  }
  hideInlineError("req-id-error");

  let book = appState.books.find((b) => String(b.id) === bookId);
  if (!book) return;

  const owner = await ownsBook(book, { id: requesterMemberId });
  if (currentMember?.id !== requesterMemberId) return;
  if (owner !== false) {
    showInlineError("req-id-error", "req-id-error-text", t(owner ? "req_err_own_book" : "err_connection"), false);
    return;
  }

  book = appState.books.find((b) => String(b.id) === bookId);
  if (!book || document.getElementById("req-book-id")?.value !== bookId) return;
  const wasAvailable = book.status === "Available";
  const type = wasAvailable ? "Request" : "Waitlist";
  if (intendedType && type !== intendedType) {
    renderRequestAction(book);
    showInlineError("req-id-error", "req-id-error-text", t(wasAvailable ? "req_err_now_available" : "req_err_now_unavailable"), false);
    return;
  }
  // My own request for this book is still live (or it's with me): nothing to add.
  if (!wasAvailable && myRequestOn(book)) {
    showInlineError("req-id-error", "req-id-error-text", t("req_err_already_requested"), false);
    return;
  }
  // One waitlist entry per round (see onWaitlistFor).
  if (!wasAvailable && onWaitlistFor(book)) {
    showInlineError("req-id-error", "req-id-error-text", t("req_err_already_waitlisted"), false);
    return;
  }
  const nowTs = Date.now();

  if (!db || !currentUser) {
    showInlineError("req-id-error", "req-id-error-text", t("err_save_failed"), false);
    return;
  }
  // One batch: the book move (for a Request), its history step and the
  // request's three records: the full one (only the requester and the
  // organizer can read it), the owner's view (name and handoff, no email or
  // Member ID) and, for a Request, the email the owner may use while it's
  // live. The owner's email is never looked up here.
  const reqId = `${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
  const fields = { bookId: String(book.id), bookTitle: book.title, type, requesterName: memberName, handoff, station, createdAt: nowTs, requestedAt: serverTimestamp() };
  try {
    const batch = writeBatch(db);
    if (wasAvailable) {
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", String(book.id)), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() });
      if (book.tier === "pass-along") {
        batch.set(doc(db, "artifacts", appId, "public", "data", "book_request_links", String(book.id)), { requestId: reqId });
      }
      addBookEvent(batch, book.id, "requested");
    } else {
      // Joining a waitlist doesn't change the book: its history step goes
      // with the waitlist request (same ID, the rules check it).
      addBookEvent(batch, book.id, "waitlisted", reqId);
      eventCache.delete(String(book.id));
      // One waitlist entry per round: my mark for this book points at it (the
      // rules refuse another until the book is Available again or I leave).
      batch.set(doc(db, "artifacts", appId, "public", "data", "waitlist_marks", `${book.id}_${requesterMemberId}`), {
        bookId: String(book.id),
        memberId: requesterMemberId,
        requestId: reqId,
        at: serverTimestamp()
      });
    }
    batch.set(doc(db, "artifacts", appId, "public", "data", "requests", reqId), {
      ...fields,
      tier: book.tier || "lend",
      owner: book.owner || "",
      requesterMemberId,
      requesterContact: contact
    });
    batch.set(doc(db, "artifacts", appId, "public", "data", "owner_requests", reqId), fields);
    if (wasAvailable) {
      batch.set(doc(db, "artifacts", appId, "public", "data", "request_contacts", reqId), {
        bookId: String(book.id),
        requesterContact: contact,
        requestedAt: serverTimestamp()
      });
    }
    await withTimeout(batch.commit());
  } catch (err) {
    console.error("Cloud request save error:", err?.code, err?.message, err);
    // The rules refuse a second request for a book that was just requested.
    const taken = wasAvailable && err?.code === "permission-denied" && (await bookWasTaken(book.id));
    showInlineError("req-id-error", "req-id-error-text", taken ? t("req_err_just_taken") : saveErrorText(err), false);
    return;
  }
  if (wasAvailable) {
    book.status = "Requested";
    renderBooks();
  }

  // The owner's alert goes out in the background (the circle's mail helper:
  // it knows the owner's address; this page doesn't). The member gets no
  // email: the request and the conversation with the owner are on My page.
  const ownerAlert = callMailHelper("request", { requestId: reqId });

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  const reqSentStatus = document.getElementById("req-sent-status");

  if (reqForm) {
    reqForm.reset();
    updateRequestStationField();
    reqForm.classList.add("hidden");
  }

  if (reqSentStatus) {
    reqSentStatus.className = "text-xs text-ink mt-1.5 leading-relaxed";
    reqSentStatus.textContent = fillTemplate(t(wasAvailable ? "req_sent_done" : "req_sent_done_waitlist"), { title: book.title });
  }

  if (reqSentBox) {
    reqSentBox.classList.remove("hidden");
  }

  showToast(
    t(wasAvailable ? "req_toast_request_title" : "req_toast_waitlist_title"),
    fillTemplate(t(wasAvailable ? "req_toast_request_msg" : "req_toast_waitlist_msg"), { title: book.title })
  );

  await ownerAlert;
}
