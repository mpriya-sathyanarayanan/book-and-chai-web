// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Shared page pieces: modals, inline errors and toasts.

import { prefillMemberFields, renderLoginReason, requireLogin } from "./login";
import { currentMember } from "./member";
import { hideSharePanel } from "./share";
import { appState } from "./state";

export function showInlineError(containerId, textId, message, showJoinLink = false) {
  const container = document.getElementById(containerId);
  const textEl = document.getElementById(textId);
  if (!container || !textEl) return;
  textEl.textContent = message;
  const joinBtn = container.querySelector("[data-i18n='inline_join_link']");
  if (joinBtn) {
    joinBtn.classList.toggle("hidden", !showJoinLink);
  }
  // Avoid showing "Join Circle" twice: hide the top link while the error offers one.
  toggleTopJoinLink(container, !showJoinLink);
  container.classList.remove("hidden");
}

export function hideInlineError(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.classList.add("hidden");
  toggleTopJoinLink(container, true);
}

function toggleTopJoinLink(container, visible) {
  const form = container.closest("form");
  const topLink = form?.querySelector("[data-i18n='add_get_id_link']");
  if (topLink) topLink.classList.toggle("hidden", !visible);
}

export function openModal(id) {
  // Adding a book needs a logged-in member: log in first, then the form opens.
  if (id === "add-book-modal" && !currentMember) {
    requireLogin("login_reason_add", () => openModal("add-book-modal"));
    return;
  }
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  if (id === "add-book-modal") {
    hideInlineError("add-id-error");
    hideSharePanel();
  }
  if (id === "login-modal") {
    hideInlineError("login-error");
    renderLoginReason();
  }
  prefillMemberFields(id);
}

export function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  // Closing the login screen without logging in drops what it was opened for.
  if (id === "login-modal" && !modal.classList.contains("hidden")) appState.afterLogin = null;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  if (id === "mail-modal") {
    const request = document.getElementById("request-modal");
    if (request?.classList.contains("invisible")) {
      request.classList.remove("invisible");
      document.getElementById("req-mail-guide")?.focus();
    }
  }
}

export function openMailGuideFromRequest() {
  document.getElementById("request-modal")?.classList.add("invisible");
  openModal("mail-modal");
  document.querySelector("#mail-modal button")?.focus();
}

export function switchToInviteModal() {
  closeModal("add-book-modal");
  openModal("invite-modal");
}

export function switchFromRequestToInviteModal() {
  closeModal("request-modal");
  openModal("invite-modal");
}

export const ALL_MODAL_IDS = ["request-modal", "add-book-modal", "invite-modal", "contact-modal", "mail-modal", "login-modal", "my-page-modal", "progress-modal"];

export function showToast(title, message) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className =
    "pointer-events-auto bg-ink text-cream p-4 rounded-sm shadow-lg border border-hairline transition-all duration-300 transform translate-y-2 opacity-0";
  toast.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div>
        <p class="toast-title font-medium text-xs uppercase tracking-wider text-cream"></p>
        <p class="toast-message text-xs text-cream/85 mt-1 leading-relaxed"></p>
      </div>
      <button type="button" class="toast-close text-cream/70 hover:text-cream text-xs cursor-pointer">✕</button>
    </div>
  `;
  // Titles and messages can contain book titles or names: set them as text.
  toast.querySelector(".toast-title").textContent = title;
  toast.querySelector(".toast-message").textContent = message;
  toast.querySelector(".toast-close").addEventListener("click", () => toast.remove());
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.remove("translate-y-2", "opacity-0");
  });

  setTimeout(() => {
    toast.classList.add("opacity-0", "translate-y-2");
    setTimeout(() => toast.remove(), 300);
  }, 4500);
}
