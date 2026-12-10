// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Shared page pieces: modals, inline errors and toasts.

import { prefillMemberFields, renderLoginReason, requireLogin } from "./login";
import { currentMember } from "./member";
import { hideSharePanel } from "./share";
import { appState } from "./state";
import { renderTutorial } from "./video";

const openDialogs = [];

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
  if (modal.classList.contains("hidden")) {
    while (openDialogs.length && !openDialogs.at(-1).modal.isConnected) openDialogs.pop();
    const previous = openDialogs.at(-1)?.modal;
    if (previous) {
      previous.inert = true;
      previous.removeAttribute("data-active-modal");
    }
    openDialogs.push({ modal, opener: document.activeElement });
    modal.setAttribute("data-active-modal", "");
    modal.scrollTop = 0;
  }
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  if (id === "tutorial-modal") renderTutorial();
  if (id === "add-book-modal") {
    hideInlineError("add-id-error");
    hideSharePanel();
  }
  if (id === "login-modal") {
    hideInlineError("login-error");
    renderLoginReason();
  }
  prefillMemberFields(id);
  if (!modal.contains(document.activeElement)) {
    modal.querySelector('button[data-i18n-aria-label="join_popup_close"]')?.focus({ preventScroll: true });
  }
}

export function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal || modal.classList.contains("hidden")) return;
  // Closing the login screen without logging in drops what it was opened for.
  if (id === "login-modal") appState.afterLogin = null;
  if (id === "tutorial-modal") {
    const player = modal.querySelector("video");
    if (player && !player.paused) player.pause();
  }
  const wasActive = modal.hasAttribute("data-active-modal");
  const entryIndex = openDialogs.findIndex((entry) => entry.modal === modal);
  const [entry] = entryIndex >= 0 ? openDialogs.splice(entryIndex, 1) : [];
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  modal.removeAttribute("data-active-modal");
  modal.inert = false;
  if (id === "mail-modal") {
    const request = document.getElementById("request-modal");
    request?.classList.remove("invisible");
  }
  if (wasActive) {
    const previous = openDialogs.at(-1)?.modal;
    if (previous) {
      previous.inert = false;
      previous.setAttribute("data-active-modal", "");
    }
    const opener = entry?.opener;
    const canRestore = opener?.isConnected && (!previous || previous.contains(opener));
    const target = canRestore ? opener : previous?.querySelector('button[data-i18n-aria-label="join_popup_close"]');
    target?.focus({ preventScroll: true });
  }
}

export function openMailGuideFromRequest() {
  document.getElementById("req-mail-guide")?.focus({ preventScroll: true });
  openModal("mail-modal");
  document.getElementById("request-modal")?.classList.add("invisible");
}

export function handleDialogKeydown(event) {
  const modal = openDialogs.at(-1)?.modal;
  if (!modal?.isConnected || event.defaultPrevented) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeModal(modal.id);
  }
  if (event.key === "Tab") {
    const controls = [...modal.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")]
      .filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    const active = document.activeElement;
    if (!controls.includes(active) || active === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
}

export function switchToInviteModal() {
  closeModal("add-book-modal");
  openModal("invite-modal");
}

export function switchFromRequestToInviteModal() {
  closeModal("request-modal");
  openModal("invite-modal");
}

export const ALL_MODAL_IDS = ["request-modal", "add-book-modal", "invite-modal", "contact-modal", "mail-modal", "login-modal", "progress-modal", "tutorial-modal"];

export function showToast(title, message, { showWordmark = false } = {}) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className =
    "pointer-events-auto bg-ink text-cream p-4 rounded-sm shadow-lg border border-hairline transition-all duration-300 transform translate-y-2 opacity-0";
  toast.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div>
        ${showWordmark ? '<div class="brand-mark confirmation-brand" aria-hidden="true"><span class="brand-dot"></span><span class="font-brand">Book &amp; Chai</span></div>' : ""}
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
