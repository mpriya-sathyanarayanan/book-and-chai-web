// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Joining the circle: issuing a Member ID, the join form and the join pop-up.

import emailjs from "@emailjs/browser";
import { emailKey } from "./emailKey";
import { doc, getDoc, runTransaction, serverTimestamp, setDoc } from "firebase/firestore";
import {
  EMAILJS_PUBLIC_KEY,
  EMAILJS_SERVICE_ID,
  EMAILJS_TEMPLATE_ID,
  appId
} from "./config";
import { appendContactLink } from "./contact";
import { currentUser, db, ensureSignedIn } from "./firebase";
import { currentLang, t } from "./i18n";
import { logoutMember } from "./login";
import { currentMember } from "./member";
import { appState } from "./state";
import { closeModal, openModal, showToast } from "./ui";
import { fillTemplate, isOffline, withTimeout } from "./util";
import { emailOn } from "./emailSwitches";
import { EMAIL_OFF_NOTE } from "./emailSwitchList";

export let lastIssuedMemberId = "";
export let lastIssuedEmail = "";

// Back to an empty Join form (after Log out): no Member ID from before.
export function resetJoinForm() {
  lastIssuedMemberId = "";
  lastIssuedEmail = "";
  const form = document.getElementById("inv-form");
  form?.reset();
  form?.classList.remove("hidden");
  document.getElementById("inv-issued-box")?.classList.add("hidden");
  const id = document.getElementById("inv-issued-id");
  if (id) id.textContent = "";
  const status = document.getElementById("inv-auto-email-status");
  if (status) status.textContent = "";
  document.getElementById("inv-error")?.classList.add("hidden");
}

// Join pop-up (lower right): for visitors who aren't logged in, once they've
// scrolled past the first screen. Closing it keeps it away for this visit.
const JOIN_POPUP_KEY = "bc_join_popup_closed";
function joinPopupClosed() {
  try {
    return sessionStorage.getItem(JOIN_POPUP_KEY) === "1";
  } catch {
    return false;
  }
}
export function renderJoinPopup() {
  const el = document.getElementById("join-popup");
  if (!el) return;
  const scrolled = window.scrollY > window.innerHeight * 0.6;
  const footer = document.querySelector(".site-footer")?.getBoundingClientRect();
  const footerVisible = footer && footer.top < window.innerHeight && footer.bottom > 0;
  const show = !currentMember && appState.memberChecked && scrolled && !joinPopupClosed() && !footerVisible;
  el.classList.toggle("hidden", !show);
  document.getElementById("join-popup-close")?.setAttribute("aria-label", t("join_popup_close"));
}
function dismissJoinPopup() {
  try {
    sessionStorage.setItem(JOIN_POPUP_KEY, "1");
  } catch {
    /* private mode: it just hides for now */
  }
  renderJoinPopup();
}
function joinFromPopup() {
  dismissJoinPopup();
  openModal("invite-modal");
}
// Header buttons: Contact us (everyone) and Log out (members).
document.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest("[data-nav]") : null;
  if (!btn) return;
  const what = btn.getAttribute("data-nav");
  if (what === "contact") openModal("contact-modal");
  else if (what === "logout") logoutMember();
});

// The pop-up's buttons: close, Join the Circle, Browse the Shelf.
document.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest("[data-join-popup]") : null;
  if (!btn) return;
  if (btn.getAttribute("data-join-popup") === "join") joinFromPopup();
  else dismissJoinPopup();
});
let joinPopupFrame = 0;
window.addEventListener("resize", renderJoinPopup);
window.addEventListener(
  "scroll",
  () => {
    if (joinPopupFrame) return;
    joinPopupFrame = requestAnimationFrame(() => {
      joinPopupFrame = 0;
      renderJoinPopup();
    });
  },
  { passive: true }
);

// Next member number from the shared counter, or null if it can't be read.
// There is deliberately no random fallback: a made-up number could clash
// with an existing member's ID.
// The rules accept at most one bump every few seconds (stamped with the
// server's clock in bumpedAt), so if two people join at once, wait and retry.
async function getNextSequentialMemberNumber() {
  if (!db || !currentUser) return null;
  const statsRef = doc(db, "artifacts", appId, "public", "data", "meta", "circle_stats");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await withTimeout(runTransaction(db, async (tx) => {
        const snap = await tx.get(statsRef);
        const currentCount = snap.exists() ? Number(snap.data().memberCount || 0) : 0;
        const updated = currentCount + 1;
        tx.set(statsRef, { memberCount: updated, updatedAt: Date.now(), bumpedAt: serverTimestamp() }, { merge: true });
        return updated;
      }));
    } catch (err) {
      console.error("Member counter error:", err?.code, err?.message, err);
      if (err?.code !== "permission-denied" || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
  }
  return null;
}

// Issue a Member ID that isn't already in use. If the counter was reset (or
// two IDs would otherwise clash), skip forward to the next free number.
async function issueFreeMemberId(prefix) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = await getNextSequentialMemberNumber();
    if (n === null) return null;
    const candidate = `BC-${prefix}-${String(n).padStart(3, "0")}`;
    try {
      const existing = await getDoc(doc(db, "artifacts", appId, "public", "data", "member_directory", candidate));
      if (!existing.exists()) return candidate;
      console.warn("Member ID already in use, trying the next number:", candidate);
    } catch (err) {
      console.error("Member ID check error:", err?.code, err?.message, err);
      return null;
    }
  }
  return null;
}

// Reserve the email before issuing an ID. member_emails can only be created,
// never read, by visitors, so an existing email shows up as a denied create and
// nobody can look up who is registered.
async function claimMemberEmail(email) {
  if (!db || !(await ensureSignedIn())) return "error";
  try {
    const ref = doc(db, "artifacts", appId, "public", "data", "member_emails", await emailKey(email));
    await withTimeout(setDoc(ref, { createdAt: Date.now() }));
    return "new";
  } catch (err) {
    if (err?.code === "timeout") return "timeout";
    if (err?.code === "permission-denied") {
      // A refusal means "already registered" only if this visitor is properly
      // signed in. Check with a read every signed-in visitor is allowed; if that
      // fails too, it's a sign-in/connection problem, not a taken email.
      try {
        await getDoc(doc(db, "artifacts", appId, "public", "data", "meta", "circle_stats"));
        return "taken";
      } catch (checkErr) {
        console.error("Email reservation refused and sign-in check failed:", checkErr?.code, checkErr?.message);
        return "error";
      }
    }
    console.error("Email reservation error:", err?.code, err?.message, err);
    return "error";
  }
}

function showInviteError(message, contactPrefill = null) {
  const el = document.getElementById("inv-error");
  if (!el) return;
  el.textContent = message;
  if (message && contactPrefill) appendContactLink(el, contactPrefill);
  el.classList.toggle("hidden", !message);
}

export async function submitInviteRequest(event) {
  event.preventDefault();
  const name = document.getElementById("inv-name").value.trim();
  const email = document.getElementById("inv-email").value.trim().toLowerCase();
  const phone = document.getElementById("inv-phone").value.trim();
  const city = document.getElementById("inv-city").value.trim();
  const vouch = document.getElementById("inv-vouch").value.trim();
  const bookIdea = document.getElementById("inv-book").value.trim();

  const submitBtn = document.querySelector("#inv-form button[type='submit']");
  showInviteError("");
  if (isOffline()) {
    showInviteError(t("err_offline"));
    return;
  }
  if (submitBtn) submitBtn.disabled = true;
  const claim = await claimMemberEmail(email);
  if (submitBtn) submitBtn.disabled = false;
  if (claim !== "new") {
    if (claim === "timeout") {
      showInviteError(t("err_timeout"));
    } else if (claim === "taken") {
      showInviteError(t("inv_err_exists"), {
        name,
        email,
        message: fillTemplate(t("contact_prefill_join_exists"), { email })
      });
    } else {
      showInviteError(t("inv_err_unavailable"));
    }
    return;
  }

  const prefix = (name.replace(/[^A-Za-z]/g, "").toUpperCase() + "READ").slice(0, 4);
  const memberId = await issueFreeMemberId(prefix);
  if (!memberId) {
    showInviteError(t("inv_err_save_failed"), {
      name,
      email,
      message: fillTemplate(t("contact_prefill_join_failed"), { email })
    });
    return;
  }
  lastIssuedMemberId = memberId;
  lastIssuedEmail = email;

  // 1) Activate the ID first. Only email it to the person once it works.
  try {
    if (!db || !currentUser) throw new Error(!db ? "database not configured" : "not signed in to database");
    const dirRef = doc(db, "artifacts", appId, "public", "data", "member_directory", memberId);
    await withTimeout(setDoc(dirRef, { memberId, emailHash: await emailKey(email), name, createdAt: Date.now() }));
  } catch (err) {
    console.error("Member directory save error:", err?.code, err?.message, err);
    showInviteError(t("inv_err_save_failed"), {
      name,
      email,
      message: fillTemplate(t("contact_prefill_join_failed"), { email })
    });
    return;
  }

  // 2) Send the welcome email with the now-active ID (its template BCCs the
  //    circle inbox). The member record below saves whether it went out.
  const sendWelcome = async () => {
    if (!(await emailOn("join_welcome"))) return { sent: false, err: EMAIL_OFF_NOTE };
    if (!(emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && EMAILJS_TEMPLATE_ID)) return { sent: false, err: "" };
    try {
      await emailjs.send(
        EMAILJS_SERVICE_ID,
        EMAILJS_TEMPLATE_ID,
        {
          to_name: name,
          to_email: email,
          member_id: memberId,
          city
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );
      return { sent: true, err: "" };
    } catch (err) {
      console.error("EmailJS send error:", err);
      return { sent: false, err: err?.text || err?.message || "EmailJS delivery failed" };
    }
  };
  const welcome = await sendWelcome();
  const autoEmailSent = welcome.sent;
  const autoEmailErr = welcome.err;

  // 3) Save the organizer's record, including whether the email went out.
  let cloudSaveErr = "";
  {
    try {
      const memberRef = doc(db, "artifacts", appId, "public", "data", "members", memberId);
      await withTimeout(setDoc(memberRef, {
        memberId,
        name,
        email,
        phone,
        city,
        vouch,
        bookIdea,
        welcomeEmailSent: autoEmailSent,
        welcomeEmailError: autoEmailErr,
        createdAt: Date.now()
      }));
    } catch (err) {
      console.error("Cloud member save error:", err?.code, err?.message, err);
      cloudSaveErr = err?.code || err?.message || "save failed";
    }
  }

  const issuedBox = document.getElementById("inv-issued-box");
  const issuedIdEl = document.getElementById("inv-issued-id");
  const autoStatusEl = document.getElementById("inv-auto-email-status");
  const invForm = document.getElementById("inv-form");

  if (issuedIdEl) issuedIdEl.textContent = memberId;
  if (autoStatusEl) {
    if (autoEmailSent) {
      autoStatusEl.className = "text-[11px] text-forest font-medium mt-2";
      autoStatusEl.textContent =
        currentLang === "ja"
          ? `✓ ${email} 宛にメールを送信しました。`
          : `✓ Email sent to ${email}.`;
    } else if (autoEmailErr && autoEmailErr !== EMAIL_OFF_NOTE) {
      autoStatusEl.className = "text-[11px] text-terracotta font-medium mt-2";
      autoStatusEl.textContent = fillTemplate(t("inv_email_failed"), { reason: autoEmailErr });
    } else {
      autoStatusEl.textContent = "";
    }
  }
  // Without a welcome email (switched off or failed), don't say "we've sent it".
  const issuedNote = document.getElementById("inv-issued-note");
  if (issuedNote) {
    issuedNote.dataset.i18n = autoEmailSent ? "inv_issued_note" : "inv_issued_note_no_email";
    issuedNote.textContent = t(issuedNote.dataset.i18n);
  }
  if (cloudSaveErr && autoStatusEl) {
    autoStatusEl.className = "text-[11px] text-terracotta font-medium mt-2";
    autoStatusEl.textContent = t("inv_warn_record_failed");
    appendContactLink(autoStatusEl, {
      name,
      email,
      message: fillTemplate(t("contact_prefill_record_failed"), { id: memberId })
    });
  }
  if (issuedBox) issuedBox.classList.remove("hidden");
  if (invForm) {
    invForm.reset();
    invForm.classList.add("hidden");
  }

  showToast("Member ID Issued", `Your ID is ${memberId}. Keep it handy to list books!`, { showLogo: true });
}

export function copyIssuedId() {
  const idText = document.getElementById("inv-issued-id")?.textContent || lastIssuedMemberId;
  if (!idText) return;
  const tempInput = document.createElement("input");
  tempInput.value = idText;
  document.body.appendChild(tempInput);
  tempInput.select();
  document.execCommand("copy");
  document.body.removeChild(tempInput);
  showToast("Copied", `${idText} copied to clipboard.`);
}

export function useIssuedIdToAddBook() {
  const idText = document.getElementById("inv-issued-id")?.textContent || lastIssuedMemberId;
  closeModal("invite-modal");
  openModal("add-book-modal");
  const idField = document.getElementById("new-member-id");
  if (idField && idText) {
    idField.value = idText;
  }
}
