// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Log in / log out, the "members only" lock on buttons, and the header nav.

import { deleteDoc, doc } from "firebase/firestore";
import { appId } from "./config";
import { currentUser, db } from "./firebase";
import { t } from "./i18n";
import { lastIssuedEmail, lastIssuedMemberId, renderJoinPopup, resetJoinForm } from "./join";
import { currentMember, setCurrentMember, verifyExistingMember } from "./member";
import { closeMyPage, openMyPage } from "./mypage";
import { newNotificationCount } from "./notifications";
import { openRequestModal } from "./requests";
import { activeScope, bookById, setShelfScope } from "./shelf";
import { appState } from "./state";
import { openChatAbout, unreadChatCount } from "./chat";
import { ALL_MODAL_IDS, closeModal, hideInlineError, openModal, showInlineError, showToast } from "./ui";
import { fillTemplate, isOffline, withTimeout } from "./util";

// Requesting, joining a waitlist, confirming a status and adding a book need
// a logged-in member. A visitor who isn't logged in sees the login screen
// first (with the reason), and the action continues once they log in.
let loginReasonKey = "";

export function requireLogin(reasonKey, action) {
  if (currentMember) {
    action();
    return;
  }
  ALL_MODAL_IDS.forEach((id) => id !== "login-modal" && closeModal(id));
  openModal("login-modal");
  appState.afterLogin = action;
  loginReasonKey = reasonKey;
  renderLoginReason();
}

export function renderLoginReason() {
  const el = document.getElementById("login-reason");
  if (!el) return;
  el.textContent = appState.afterLogin && loginReasonKey ? t(loginReasonKey) : "";
  el.classList.toggle("hidden", !(appState.afterLogin && loginReasonKey));
}

// Tapping a disabled (logged-out) action on a book card: a small popup by
// the button explains why, with a Log in button that continues the action.
export function showLockPopover(btn, reasonKey = "", continueWith = null) {
  hideLockPopover();
  const action = btn.dataset.bookAction;
  const bookId = btn.dataset.bookId;
  const book = bookById(bookId);
  reasonKey ||= action === "chat" ? "login_reason_message" : book?.status === "Available" ? "login_reason_request" : "login_reason_waitlist";
  continueWith ||= () => (action === "chat" ? openChatAbout(bookId) : openRequestModal(bookId));
  const pop = document.createElement("div");
  pop.id = "lock-pop";
  pop.className = "lock-pop";
  pop.setAttribute("role", "dialog");
  pop.innerHTML = `<p></p><button type="button" class="book-btn-primary cursor-pointer"></button>`;
  pop.querySelector("p").textContent = t(reasonKey);
  const loginBtn = pop.querySelector("button");
  loginBtn.textContent = t("nav_login");
  loginBtn.addEventListener("click", () => {
    hideLockPopover();
    requireLogin(reasonKey, continueWith);
  });
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth || 240;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  pop.style.top = `${r.top - (pop.offsetHeight || 90) - 8}px`;
  if (r.top < 120) pop.style.top = `${r.bottom + 8}px`;
  setTimeout(() => document.addEventListener("click", onLockOutside, true), 0);
  // Hide it once the page scrolls away from the button.
  const startY = window.scrollY;
  lockScroll = () => {
    if (Math.abs(window.scrollY - startY) > 40) hideLockPopover();
  };
  window.addEventListener("scroll", lockScroll, { passive: true });
}
let lockScroll = null;

function onLockOutside(e) {
  if (!e.target.closest("#lock-pop")) hideLockPopover();
}

function hideLockPopover() {
  document.getElementById("lock-pop")?.remove();
  if (lockScroll) window.removeEventListener("scroll", lockScroll);
  lockScroll = null;
  document.removeEventListener("click", onLockOutside, true);
}

// Bookshelf "+ Add Book": looks disabled while logged out (tap = popup).
export function onShelfAddClick(btn) {
  if (currentMember) openModal("add-book-modal");
  else showLockPopover(btn, "login_reason_add", () => openModal("add-book-modal"));
}

function renderShelfAddBtn() {
  const btn = document.getElementById("shelf-add-btn");
  if (!btn) return;
  const locked = !currentMember;
  btn.classList.toggle("is-locked", locked);
  if (locked) {
    btn.setAttribute("aria-disabled", "true");
    btn.dataset.tip = t("login_tip_add");
  } else {
    btn.removeAttribute("aria-disabled");
    delete btn.dataset.tip;
  }
}

// After Join the Circle: log in with the new ID straight away.
export function loginWithIssuedId() {
  const id = document.getElementById("inv-issued-id")?.textContent?.trim() || lastIssuedMemberId;
  closeModal("invite-modal");
  openModal("login-modal");
  const idField = document.getElementById("login-member-id");
  const emailField = document.getElementById("login-email");
  if (idField && id) idField.value = id;
  if (emailField && lastIssuedEmail) emailField.value = lastIssuedEmail;
}

export async function submitLogin(event) {
  event.preventDefault();
  const memberId = document.getElementById("login-member-id").value.trim().toUpperCase();
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  if (isOffline()) {
    showInlineError("login-error", "login-error-text", t("err_offline"), false);
    return;
  }
  const btn = document.querySelector("#login-form button[type='submit']");
  if (btn) {
    btn.disabled = true;
    btn.textContent = t("login_checking");
  }
  const check = await verifyExistingMember(memberId, email);
  if (btn) {
    btn.disabled = false;
    btn.textContent = t("login_btn");
  }
  if (!check.valid) {
    if (check.reason === "email_mismatch") {
      showInlineError("login-error", "login-error-text", t("err_member_email_mismatch"), false);
    } else if (check.reason === "connection" || check.reason === "offline") {
      showInlineError("login-error", "login-error-text", t("err_connection"), false);
    } else {
      showInlineError("login-error", "login-error-text", t("err_member_not_found"), true);
    }
    return;
  }
  hideInlineError("login-error");
  event.target.reset();
  const next = appState.afterLogin;
  closeModal("login-modal");
  showToast(t("login_welcome_title"), fillTemplate(t("login_welcome_msg"), { name: currentMember?.name || memberId }), { showWordmark: true });
  // Point out where My page lives from now on (the button at the top).
  const myPageBtn = document.getElementById("member-nav-btn");
  if (myPageBtn) {
    myPageBtn.classList.add("hint-pulse");
    setTimeout(() => myPageBtn.classList.remove("hint-pulse"), 6000);
  }
  // Continue with what they were doing (request, add a book…), else My page.
  if (next) next();
  else openMyPage();
}

export async function logoutMember() {
  if (db && currentUser) {
    try {
      await withTimeout(deleteDoc(doc(db, "artifacts", appId, "public", "data", "member_sessions", currentUser.uid)));
    } catch (err) {
      console.error("Log out error:", err?.code, err?.message, err);
    }
  }
  setCurrentMember(null);
  closeMyPage();
  clearMemberForms();
  showToast(t("logout_title"), t("logout_msg"));
}

// Clear form data from the previous member when the session ends.
export function clearMemberForms() {
  resetJoinForm();
  document.getElementById("login-form")?.reset();
  document.getElementById("contact-form")?.reset();
  document.getElementById("login-reason")?.classList.add("hidden");
  for (const id of ["req-member-id", "req-contact", "req-member-name", "new-member-id", "new-owner-email", "new-owner"]) {
    const el = document.getElementById(id);
    if (el) el.value = "";
  }
}

// Header button: "Log in" or "My page" with the number of new notifications.
export function onMemberNavClick() {
  if (currentMember) openMyPage();
  else openModal("login-modal");
}

export function renderMemberNav() {
  const label = currentMember ? t("nav_my_page") : t("nav_login");
  const notificationCount = currentMember ? newNotificationCount() : 0;
  const messageCount = currentMember ? unreadChatCount() : 0;
  const count = notificationCount + messageCount;
  document.getElementById("hero-activity")?.classList.toggle("hidden", count === 0);
  for (const [buttonId, countId, total] of [
    ["hero-activity-notifications", "hero-activity-notification-count", notificationCount],
    ["hero-activity-messages", "hero-activity-message-count", messageCount]
  ]) {
    document.getElementById(buttonId)?.classList.toggle("hidden", total === 0);
    const badge = document.getElementById(countId);
    if (badge) badge.textContent = String(total);
  }
  document.body.classList.toggle("is-member", Boolean(currentMember));
  const languageSwitcher = document.getElementById("language-switcher");
  const languageContainer = document.getElementById(currentMember ? "footer-meta" : "header-actions");
  if (languageSwitcher && languageContainer && languageSwitcher.parentElement !== languageContainer) {
    languageContainer.append(languageSwitcher);
  }
  // "My books" is for logged-in members only: back to All after Log out.
  if (!currentMember && activeScope !== "all") setShelfScope("all");
  renderJoinPopup();
  renderShelfAddBtn();
  for (const id of ["member-nav-label"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = label;
  }
  for (const id of ["member-nav-badge"]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = String(count);
    el.classList.toggle("hidden", count === 0);
  }
  const navBtn = document.getElementById("member-nav-btn");
  if (navBtn) navBtn.setAttribute("aria-label", count ? `${label} (${count})` : label);
  // On phones these buttons show only their icon, so name them for screen readers.
  document.getElementById("logout-nav-btn")?.setAttribute("aria-label", t("nav_logout"));
  document.getElementById("contact-nav-btn")?.setAttribute("aria-label", t("nav_contact_us"));
}

// Use the signed-in member's identity. Guests can still enter contact details.
export function prefillMemberFields(modalId) {
  const member = currentMember;
  const name = member?.name || member?.id;
  const fields = {
    "request-modal": { "req-member-id": member?.id, "req-contact": member?.email, "req-member-name": name },
    "add-book-modal": { "new-member-id": member?.id, "new-owner-email": member?.email, "new-owner": name },
    "contact-modal": { "contact-member-id": member?.id, "contact-name": name, "contact-email": member?.email }
  }[modalId];
  for (const [id, value] of Object.entries(fields || {})) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (member || el.readOnly) el.value = value || "";
    el.readOnly = Boolean(member) || id === "contact-member-id";
  }
}
