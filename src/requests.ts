// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Requesting a book (Request / Pass Along form).

import emailjs from "@emailjs/browser";
import { doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import {
  CIRCLE_EMAIL,
  EMAILJS_PUBLIC_KEY,
  EMAILJS_REQUEST_TEMPLATE_ID,
  EMAILJS_SERVICE_ID,
  EMAILJS_TEMPLATE_ID,
  appId
} from "./config";
import { currentUser, db } from "./firebase";
import { addBookEvent, eventCache } from "./history";
import { currentLang, t } from "./i18n";
import { requireLogin } from "./login";
import { callMailHelper, mailExtras } from "./mail";
import { currentMember, verifyExistingMember } from "./member";
import { openMyPage } from "./mypage";
import { isMyBook, otherAvailableCopy, renderBooks } from "./shelf";
import { appState } from "./state";
import { hideInlineError, openModal, showInlineError, showToast } from "./ui";
import { fillTemplate, isOffline, saveErrorText, withTimeout } from "./util";
import { emailOn } from "./emailSwitches";
import { myRequestOn, onWaitlistFor } from "./myrequests";
import { EMAIL_OFF_NOTE } from "./emailSwitchList";

export function openRequestModal(bookId) {
  const book = appState.books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  if (!currentMember) {
    requireLogin(book.status === "Available" ? "login_reason_request" : "login_reason_waitlist", () => openRequestModal(bookId));
    return;
  }
  if (isMyBook(book)) {
    openMyPage("books");
    return;
  }

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  if (reqForm) reqForm.classList.remove("hidden");
  if (reqSentBox) reqSentBox.classList.add("hidden");
  hideInlineError("req-id-error");

  document.getElementById("req-book-id").value = String(book.id);
  document.getElementById("req-modal-title").textContent = book.title;
  document.getElementById("req-modal-meta").textContent = `by ${book.author} · Shared by ${book.owner} (${book.city})`;

  const isAvailable = book.status === "Available";
  const eyebrowEl = document.getElementById("req-modal-eyebrow");
  const btnTextEl = document.getElementById("req-submit-btn-text");
  if (eyebrowEl) {
    eyebrowEl.textContent = isAvailable ? t("req_eyebrow_request") : t("req_eyebrow_waitlist");
  }
  if (btnTextEl) {
    btnTextEl.textContent = isAvailable ? t("req_btn_request") : t("req_btn_waitlist");
  }

  const handoffEl = document.getElementById("req-handoff");
  if (handoffEl) {
    handoffEl.value =
      book.city === "Nationwide Mail"
        ? "Japan Post Mail (Click Post ¥185 - Receiver Pays)"
        : "Local Station Handoff (Free)";
  }
  toggleRequestPostalNote();
  // Joining a waitlist while another member's copy (one or more) is on the
  // shelf and available: a message to check the shelf. Joining stays possible.
  document.getElementById("req-other-copy")?.classList.toggle("hidden", isAvailable || !otherAvailableCopy(book));
  openModal("request-modal");
}

export function toggleRequestPostalNote() {
  const handoffEl = document.getElementById("req-handoff");
  const postalNoteEl = document.getElementById("req-postal-note");
  const stationInputEl = document.getElementById("req-station");
  if (!handoffEl || !stationInputEl) return;

  const isJapanPost = handoffEl.value.includes("Japan Post Mail");
  if (postalNoteEl) {
    postalNoteEl.classList.toggle("hidden", !isJapanPost);
  }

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

  const book = appState.books.find((b) => String(b.id) === bookId);
  if (!book) return;

  const wasAvailable = book.status === "Available";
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
  const type = wasAvailable ? "Request" : "Waitlist";
  const fields = { bookId: String(book.id), bookTitle: book.title, type, requesterName: memberName, handoff, station, createdAt: nowTs, requestedAt: serverTimestamp() };
  try {
    const batch = writeBatch(db);
    if (wasAvailable) {
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", String(book.id)), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() });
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

  // Emails go out in the background, both at once, so the member sees the
  // request as done as soon as it's saved. The owner's alert goes through the
  // circle's mail helper (it knows the owner's address; this page doesn't).
  // The requester's own copy is sent from here: it only needs their address.
  const ownerAlert = callMailHelper("request", { requestId: reqId });
  const requesterCopy = (async () => {
    const requestTemplateId = EMAILJS_REQUEST_TEMPLATE_ID || EMAILJS_TEMPLATE_ID;
    if (!(await emailOn("request_copy"))) return { sent: false, reason: EMAIL_OFF_NOTE };
    if (!(emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && requestTemplateId && contact.includes("@"))) {
      return { sent: false, reason: "" };
    }
    try {
      await emailjs.send(
        EMAILJS_SERVICE_ID,
        requestTemplateId,
        {
          to_name: memberName,
          to_email: contact,
          email_intro: wasAvailable
            ? `Your request for "${book.title}" has been sent to ${book.owner}. Here are your handoff details:`
            : `You're on the waitlist for "${book.title}". We'll email you when it's available again.`,
          ...mailExtras({
            subject: wasAvailable ? `Your request for "${book.title}"` : `You're on the waitlist for "${book.title}"`,
            rows: [["Book", book.title], ["Shared by", book.owner], ["Handoff", handoff], ["Station / City", station]],
            footer: wasAvailable
              ? `${book.owner} will email you to arrange the handoff. You can follow it on your My page.`
              : `First come, first served: when it's back, tap Request now on your My page.`
          }),
          book_title: book.title,
          owner_name: book.owner,
          owner_email: "",
          requester_name: memberName,
          requester_contact: contact,
          handoff_method: handoff,
          station_or_city: station,
          reply_to: CIRCLE_EMAIL || contact
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );
      return { sent: true, reason: "" };
    } catch (err) {
      console.error("EmailJS requester confirmation error:", err);
      return { sent: false, reason: err?.text || err?.message || "EmailJS delivery blocked" };
    }
  })();

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  const reqSentStatus = document.getElementById("req-sent-status");

  if (reqForm) {
    reqForm.reset();
    toggleRequestPostalNote();
    reqForm.classList.add("hidden");
  }

  // Shown at once; updated below when the requester's copy has gone out. A
  // copy switched off on the admin page isn't a failure for the member: they
  // just don't get the "check your inbox" wording.
  const setText = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.dataset.i18n = key;
    el.textContent = t(key);
  };
  const setSentStatus = (copy) => {
    const failed = copy && !copy.sent && copy.reason && copy.reason !== EMAIL_OFF_NOTE;
    setText("req-sent-badge", copy?.sent ? "req_sent_badge" : "req_sent_badge_plain");
    setText("req-sent-hint", copy?.sent ? "req_sent_hint" : "req_sent_hint_no_copy");
    if (!reqSentStatus) return;
    if (copy?.sent) {
      reqSentStatus.className = "text-xs text-forest font-medium mt-1.5 leading-relaxed";
      reqSentStatus.textContent =
        currentLang === "ja"
          ? `✓ 「${book.title}」のリクエストメールを送信しました。`
          : `✓ Email sent for "${book.title}".`;
    } else if (failed) {
      reqSentStatus.className = "text-xs text-terracotta font-medium mt-1.5 leading-relaxed";
      reqSentStatus.textContent = fillTemplate(t("req_email_failed"), { reason: copy.reason });
    } else {
      reqSentStatus.className = "text-xs text-ink mt-1.5 leading-relaxed";
      reqSentStatus.textContent =
        currentLang === "ja"
          ? `✓ 「${book.title}」のリクエストを受け付けました。`
          : `✓ Request submitted for "${book.title}".`;
    }
  };
  setSentStatus(null);

  if (reqSentBox) {
    reqSentBox.classList.remove("hidden");
  }

  showToast(
    t(wasAvailable ? "req_toast_request_title" : "req_toast_waitlist_title"),
    fillTemplate(t(wasAvailable ? "req_toast_request_msg" : "req_toast_waitlist_msg"), { title: book.title })
  );

  // Now wait for the emails (the screen already shows the request as done).
  const [, copy] = await Promise.all([ownerAlert, requesterCopy]);
  setSentStatus(copy);
}
